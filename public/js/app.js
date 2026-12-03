const App = (function (document, supabase, htmx) {
  let supabaseClient;
  let authToken = null;
  let refreshToken = null;
  let isInitialized = false;
  let mockModeEnabled = false;
  let mockSession = null;

  let calendar;

  // Lazy-loading utilities for on-demand script/stylesheet loading
  const _loadedAssets = new Set();
  // A second caller while a script is still downloading waits for the same load.
  const _pendingScripts = new Map();

  const _loadScript = (src, options = {}) => {
    const { crossOrigin } = options;
    if (_loadedAssets.has(src)) return Promise.resolve();
    if (_pendingScripts.has(src)) return _pendingScripts.get(src);
    if (document.querySelector(`script[src="${src}"]`)) {
      _loadedAssets.add(src);
      return Promise.resolve();
    }
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      if (crossOrigin) {
        script.crossOrigin = crossOrigin;
      }
      script.onload = () => { _loadedAssets.add(src); _pendingScripts.delete(src); resolve(); };
      script.onerror = (e) => { _pendingScripts.delete(src); reject(e); };
      document.head.appendChild(script);
    });
    _pendingScripts.set(src, loading);
    return loading;
  };

  const _loadStylesheet = (href, options = {}) => {
    const { crossOrigin } = options;
    if (_loadedAssets.has(href)) return;
    if (document.querySelector(`link[href="${href}"]`)) {
      _loadedAssets.add(href);
      return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    if (crossOrigin) {
      link.crossOrigin = crossOrigin;
    }
    document.head.appendChild(link);
    _loadedAssets.add(href);
  };

  // Popper must be loaded before tippy — tippy's UMD wrapper captures
  // window.Popper at IIFE execution time; loading them in parallel races.
  const _loadTippy = () => _loadScript('https://unpkg.com/@popperjs/core@2')
    .then(() => _loadScript('https://unpkg.com/tippy.js@6'))
    .then(() => {
      _loadStylesheet('https://unpkg.com/tippy.js@6/themes/light-border.css');
    });

  // A tap fires mouseenter and then mouseleave straight away, so a hover
  // trigger shows and hides the tooltip in one tap. Touch-only screens open
  // it on tap instead, and close it on a tap elsewhere.
  const _canHover = () => !window.matchMedia || !window.matchMedia('(hover: none)').matches;

  const _initTooltips = (root) => {
    const container = root || document;
    const els = container.querySelectorAll('[data-tooltip-markdown]');
    if (!els.length) return;
    const doInit = () => {
      if (typeof tippy !== 'function') return;
      els.forEach((el) => {
      try {
        if (el._tippy) return;
        const ref = el.getAttribute('data-tooltip-markdown');
        let contentEl = null;
        if (ref) {
          if (ref.startsWith('#')) {
            const id = ref.slice(1);
            contentEl = document.getElementById(id) || (container.getElementById ? container.getElementById(id) : null);
          }
          if (!contentEl) {
            try { contentEl = container.querySelector(ref) || document.querySelector(ref); } catch (_) { /* ignore */ }
          }
        }
        if (!contentEl && el.nextElementSibling && el.nextElementSibling.classList && el.nextElementSibling.classList.contains('tooltip-markdown')) {
          contentEl = el.nextElementSibling;
        }
        if (!contentEl) return;
        tippy(el, {
          trigger: _canHover() ? 'mouseenter focus' : 'click',
          theme: 'light-border',
          allowHTML: true,
          interactive: true,
          maxWidth: 350,
          content: contentEl.innerHTML,
          placement: 'top',
          appendTo: () => document.body,
        });
      } catch (e) { /* noop per element */ }
    });
    };
    if (typeof tippy === 'function') { doInit(); } else { _loadTippy().then(doInit).catch(() => {}); }
  };

  const _loadTomSelect = () => {
    _loadStylesheet('https://cdn.jsdelivr.net/npm/tom-select@2/dist/css/tom-select.bootstrap5.min.css');
    return _loadScript('https://cdn.jsdelivr.net/npm/tom-select@2/dist/js/tom-select.complete.min.js');
  };

  const _loadCropper = () => {
    _loadStylesheet('https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.min.css');
    return _loadScript('https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.min.js');
  };

  const _loadToastUI = () => {
    _loadStylesheet('https://uicdn.toast.com/editor/latest/toastui-editor.min.css');
    return _loadScript('https://uicdn.toast.com/editor/latest/toastui-editor-all.min.js');
  };

  const _loadFullCalendar = () => _loadScript('https://cdn.jsdelivr.net/npm/fullcalendar@6.1.19/index.global.min.js');

  const _getAuthToken = () => {
    return authToken || localStorage.getItem('authToken');
  };

  const _setTokens = (token, refresh) => {
    authToken = token;
    refreshToken = refresh;
    localStorage.setItem('authToken', token);
    localStorage.setItem('refreshToken', refresh);
  };

  const _clearTokens = () => {
    authToken = null;
    refreshToken = null;
    localStorage.removeItem('authToken');
    localStorage.removeItem('refreshToken');
  };

  const _getRefreshToken = () => {
    return refreshToken || localStorage.getItem('refreshToken');
  };

  const TOAST_AUTO_DISMISS_MS = 5000;
  let toastTimer = null;

  const _displayNotification = (alertType, message, { action } = {}) => {
    const messageContainer = document.getElementById('alerts');
    const validTypes = ['danger', 'success', 'info', 'warning', 'primary', 'link'];
    const safeType = validTypes.includes(alertType) ? alertType : 'info';
    const notification = document.createElement('div');
    notification.className = `notification is-${safeType}`;
    const dismiss = document.createElement('button');
    dismiss.className = 'delete';
    dismiss.setAttribute('aria-label', 'Dismiss');
    dismiss.addEventListener('click', () => notification.remove());
    notification.appendChild(dismiss);
    notification.appendChild(document.createTextNode(message));
    if (action && action.label && typeof action.run === 'function') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button is-small is-light ml-3';
      button.textContent = action.label;
      button.addEventListener('click', () => { notification.remove(); action.run(); });
      notification.appendChild(button);
    }
    clearTimeout(toastTimer);
    toastTimer = null;
    messageContainer.innerHTML = '';
    messageContainer.appendChild(notification);
    // Errors stay until dismissed so a user can't miss why a save failed.
    if (safeType !== 'danger') {
      toastTimer = setTimeout(() => notification.remove(), TOAST_AUTO_DISMISS_MS);
    }
  }

  const _displayError = (message) => {
    _displayNotification('danger', message);
  }

  const _extractErrorMessage = (response) => {
    const fallback = 'An unexpected error occurred. Please try again.';
    if (!response) return fallback;
    const raw = String(response).trim();
    if (!raw) return fallback;

    const template = document.createElement('template');
    template.innerHTML = raw;
    const text = template.content.textContent.trim();
    return text || raw;
  };

  // Copy text to the clipboard, falling back to a temporary textarea +
  // execCommand for insecure contexts or browsers without the async API.
  const _copyToClipboard = (text) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'absolute';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (ok) { resolve(); } else { reject(new Error('copy command failed')); }
      } catch (err) {
        reject(err);
      }
    });
  };

  // --- In-app bug reporter -------------------------------------------------

  const FEEDBACK_CONSOLE_LIMIT = 50;
  const FEEDBACK_MESSAGE_LIMIT = 500;
  const FEEDBACK_SCREENSHOT_MAX_WIDTH = 1400;
  const FEEDBACK_CONSOLE_LEVELS = ['log', 'info', 'warn', 'error', 'debug'];

  // Ring buffer of recent console output, offered (opt-in, and only for bug
  // reports) as part of a report. It records; it never suppresses -- every
  // call is forwarded to the real console untouched.
  const _consoleEntries = [];

  const _formatConsoleArg = (arg) => {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
    try {
      return JSON.stringify(arg);
    } catch (e) {
      return String(arg);
    }
  };

  const _recordConsoleEntry = (level, args) => {
    const message = Array.from(args).map(_formatConsoleArg).join(' ').slice(0, FEEDBACK_MESSAGE_LIMIT);
    _consoleEntries.push({ level, at: new Date().toISOString(), message });
    // Oldest out, so the entries nearest the report are the ones kept.
    if (_consoleEntries.length > FEEDBACK_CONSOLE_LIMIT) _consoleEntries.shift();
  };

  // Patches window.console rather than the free `console` binding: in the
  // browser they are the same object, but under jsdom they are not, and
  // patching the test runner's own console would capture its output too.
  //
  // Called at script-evaluation time (below), not on DOMContentLoaded, so an
  // error thrown while the rest of the page is still loading is already in
  // the buffer when the user opens the reporter.
  const _installConsoleRecorder = () => {
    const target = (typeof window !== 'undefined' && window.console) || console;
    if (!target || target.__arFeedbackRecorder) return;

    for (const level of FEEDBACK_CONSOLE_LEVELS) {
      const original = target[level];
      if (typeof original !== 'function') continue;
      target[level] = function (...args) {
        try { _recordConsoleEntry(level, args); } catch (e) { /* logging must never throw */ }
        return original.apply(this, args);
      };
    }
    target.__arFeedbackRecorder = true;

    // An uncaught error and a rejected promise never reach console.error on
    // their own -- the browser reports them itself -- so they are captured
    // separately, and they are exactly what a bug report needs.
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('error', (event) => {
        _recordConsoleEntry('error', [
          event.message || 'Uncaught error',
          event.filename ? `(${event.filename}:${event.lineno})` : ''
        ]);
      });
      window.addEventListener('unhandledrejection', (event) => {
        _recordConsoleEntry('error', ['Unhandled promise rejection:', event.reason]);
      });
    }
  };

  _installConsoleRecorder();

  const _getConsoleLog = () => _consoleEntries.slice();

  const _getBrowserInfo = () => {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const win = typeof window !== 'undefined' ? window : {};
    const screenInfo = win.screen || {};
    let timezone = '';
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (e) {
      timezone = '';
    }
    return {
      userAgent: nav.userAgent || '',
      platform: nav.platform || '',
      language: nav.language || '',
      viewport: win.innerWidth ? `${win.innerWidth}x${win.innerHeight}` : '',
      screen: screenInfo.width ? `${screenInfo.width}x${screenInfo.height}` : '',
      devicePixelRatio: win.devicePixelRatio != null ? String(win.devicePixelRatio) : '',
      timezone,
      online: nav.onLine === undefined ? '' : String(nav.onLine),
      cookiesEnabled: nav.cookieEnabled === undefined ? '' : String(nav.cookieEnabled)
    };
  };

  const _loadHtml2Canvas = () => _loadScript(
    'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    { crossOrigin: 'anonymous' }
  );

  const _dataUrlToBlob = (dataUrl) => {
    const [meta, base64] = String(dataUrl).split(',');
    const mime = (meta.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  };

  const _downscaleCanvas = (canvas, maxWidth) => {
    if (!canvas.width || canvas.width <= maxWidth) return canvas;
    const ratio = maxWidth / canvas.width;
    const target = document.createElement('canvas');
    target.width = Math.round(canvas.width * ratio);
    target.height = Math.round(canvas.height * ratio);
    target.getContext('2d').drawImage(canvas, 0, 0, target.width, target.height);
    return target;
  };

  // Captures the visible viewport -- what the reporter is actually looking at
  // -- with the reporter's own UI excluded, so an open modal doesn't cover
  // the thing being reported. JPEG rather than PNG: a full-width PNG
  // routinely lands past the route's 4 MB cap.
  const _captureScreenshot = async () => {
    await _loadHtml2Canvas();
    const html2canvas = window.html2canvas;
    if (typeof html2canvas !== 'function') {
      throw new Error('The screenshot tool could not be loaded.');
    }

    const canvas = await html2canvas(document.body, {
      backgroundColor: '#ffffff',
      logging: false,
      useCORS: true,
      scale: 1,
      x: window.scrollX,
      y: window.scrollY,
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
      ignoreElements: (el) => Boolean(el && el.hasAttribute && el.hasAttribute('data-feedback-widget'))
    });

    const dataUrl = _downscaleCanvas(canvas, FEEDBACK_SCREENSHOT_MAX_WIDTH).toDataURL('image/jpeg', 0.85);
    // One conversion, so the preview the user approves is byte-for-byte the
    // image that gets uploaded.
    return { dataUrl, blob: _dataUrlToBlob(dataUrl) };
  };

  const _submitFeedback = async ({ kind, title, description, screenshotBlob, browserInfo, consoleLog }) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('title', title);
    form.append('description', description);
    form.append('page_url', window.location.href);
    if (browserInfo) form.append('browser_info', JSON.stringify(browserInfo));
    if (consoleLog) form.append('console_log', JSON.stringify(consoleLog));
    if (screenshotBlob) form.append('screenshot', screenshotBlob, 'screenshot.jpg');

    const token = _getAuthToken();
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch('/feedback', { method: 'POST', headers, body: form });

    let payload = null;
    try {
      payload = await response.json();
    } catch (e) {
      payload = null;
    }

    if (!response.ok) {
      throw new Error((payload && payload.error) || 'Could not file the report. Please try again.');
    }
    // A stale token redirects to the sign-in page, which fetch follows and
    // reports as a cheerful 200 -- so success is the issue URL, not the status.
    if (!payload || !payload.url) {
      throw new Error('Your session has expired. Sign in again and retry.');
    }
    return payload;
  };

  const _reportAuthError = (context, error) => {
    console.error(`[auth] ${context}`, error);
    _displayError(error?.message || 'Authentication failed');
  };

  function _toggleFormLoading(form, isLoading) {
    if (!form) return;
    // Overlay for whole form
    form.classList.toggle('has-form-overlay', !!isLoading);
    let overlay = form.querySelector('.form-loading-overlay');
    if (isLoading) {
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'form-loading-overlay';
        const spinner = document.createElement('div');
        spinner.className = 'form-loading-spinner';
        overlay.appendChild(spinner);
        form.appendChild(overlay);
      }
    } else if (overlay) {
      overlay.remove();
    }

    // Bulma loading indicators
    const submitButton = form.querySelector('button[type="submit"]');
    const controls = form.querySelectorAll('input, button, select, textarea');
    const bulmaControls = form.querySelectorAll('.control');
    if (submitButton) {
      if (isLoading) {
        submitButton.classList.add('is-loading');
      } else {
        submitButton.classList.remove('is-loading');
      }
    }
    bulmaControls.forEach((el) => {
      if (isLoading) {
        el.classList.add('is-loading');
      } else {
        el.classList.remove('is-loading');
      }
    });
    controls.forEach((el) => {
      if (isLoading) {
        el.setAttribute('disabled', 'disabled');
      } else {
        el.removeAttribute('disabled');
      }
    });
    form.setAttribute('aria-busy', isLoading ? 'true' : 'false');
  }

  const _safeParseJson = (value) => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  };

  const _normalizeCropData = (data, imageData) => {
    if (!data || !imageData || !imageData.naturalWidth || !imageData.naturalHeight) return null;
    const naturalWidth = imageData.naturalWidth;
    const naturalHeight = imageData.naturalHeight;
    if (!naturalWidth || !naturalHeight) return null;
    return {
      x: data.x / naturalWidth,
      y: data.y / naturalHeight,
      width: data.width / naturalWidth,
      height: data.height / naturalHeight,
      naturalWidth,
      naturalHeight
    };
  };

  const _applyCropToElement = (el, src, crop) => {
    if (!el) return;
    const isPreview = el.classList.contains('profile-image-editor__preview');
    const isRenderedImage = el.hasAttribute('data-cropped-image');
    if (!src) {
      el.style.backgroundImage = '';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      if (!isPreview) {
        el.style.removeProperty('aspect-ratio');
      }
      return;
    }
    el.style.backgroundImage = `url(${src})`;
    const width = crop?.width;
    const height = crop?.height;
    const x = crop?.x || 0;
    const y = crop?.y || 0;
    if (width && height) {
      const sizeX = `${(100 / width).toFixed(4)}%`;
      const sizeY = `${(100 / height).toFixed(4)}%`;
      // background-position percent aligns the P% point of the image to the P%
      // point of the container, so the correct value is x/(1-width), not -x/width.
      const posX = `${(width >= 1 ? 0 : x / (1 - width) * 100).toFixed(4)}%`;
      const posY = `${(height >= 1 ? 0 : y / (1 - height) * 100).toFixed(4)}%`;
      el.style.backgroundSize = `${sizeX} ${sizeY}`;
      el.style.backgroundPosition = `${posX} ${posY}`;
      // Don't override aspect-ratio for preview - let CSS handle it
      // For rendered images, always use 4:3 aspect ratio
      if (!isPreview) {
        if (isRenderedImage) {
          el.style.aspectRatio = '4 / 3';
        } else {
          el.style.aspectRatio = `${width} / ${height}`;
        }
      }
    } else {
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      if (!isPreview) {
        if (isRenderedImage) {
          el.style.aspectRatio = '4 / 3';
        } else {
          el.style.removeProperty('aspect-ratio');
        }
      }
    }
  };

  const _applySavedCrops = (root) => {
    const container = root || document;
    container.querySelectorAll('[data-cropped-image]').forEach((el) => {
      const src = el.getAttribute('data-image-src');
      if (!src) return;
      const crop = {
        x: parseFloat(el.getAttribute('data-crop-x')) || 0,
        y: parseFloat(el.getAttribute('data-crop-y')) || 0,
        width: parseFloat(el.getAttribute('data-crop-width')) || 0,
        height: parseFloat(el.getAttribute('data-crop-height')) || 0,
      };
      const hasCrop = crop.width > 0 && crop.height > 0;
      _applyCropToElement(el, src, hasCrop ? crop : null);
    });
  };

  const _initImageCroppers = (root) => {
    const containerList = (root || document).querySelectorAll('[data-image-cropper]');
    if (!containerList.length) return;
    const doInit = () => {
    if (typeof Cropper === 'undefined') return;
    containerList.forEach((container) => {
      if (container.dataset.initialized === 'true') return;
      const img = container.querySelector('[data-cropper-image]');
      const preview = container.querySelector('[data-crop-preview]');
      const placeholder = container.querySelector('[data-crop-placeholder]');

      const imageSelector = container.dataset.imageInput || container.getAttribute('data-image-input');
      const cropSelector = container.dataset.cropInput || container.getAttribute('data-crop-input');
      const urlInput = imageSelector
        ? (container.querySelector(imageSelector) || (root || document).querySelector(imageSelector))
        : container.querySelector('input[name="image_url"]');
      const cropInput = cropSelector
        ? (container.querySelector(cropSelector) || (root || document).querySelector(cropSelector))
        : container.querySelector('input[name="image_crop"]');

      if (!img || !urlInput || !cropInput || !preview) return;

      container.dataset.initialized = 'true';

      let cropper;
      let currentUrl = (urlInput.value || '').trim();
      const defaultPlaceholderText = placeholder ? placeholder.textContent : '';

      const syncPreview = () => {
        if (!img.getAttribute('src')) {
          cropInput.value = '';
          _applyCropToElement(preview, null, null);
          if (placeholder) placeholder.hidden = false;
          return;
        }
        if (cropper) {
          const data = cropper.getData();
          const imageData = cropper.getImageData();
          const normalized = _normalizeCropData(data, imageData);
          if (normalized) {
            cropInput.value = JSON.stringify(normalized);
            _applyCropToElement(preview, img.src, normalized);
          }
        } else {
          cropInput.value = '';
          _applyCropToElement(preview, img.src, null);
        }
      };

      const applySavedCrop = (savedCrop) => {
        if (cropper && savedCrop && savedCrop.width && savedCrop.height && savedCrop.naturalWidth && savedCrop.naturalHeight) {
          cropper.setData({
            x: savedCrop.x * savedCrop.naturalWidth,
            y: savedCrop.y * savedCrop.naturalHeight,
            width: savedCrop.width * savedCrop.naturalWidth,
            height: savedCrop.height * savedCrop.naturalHeight,
          });
        }
        syncPreview();
      };

      const destroyCropper = () => {
        if (cropper) {
          cropper.destroy();
          cropper = null;
        }
      };

      const handleUrlChange = (url) => {
        const nextUrl = (url || '').trim();
        if (nextUrl === currentUrl) return;
        currentUrl = nextUrl;
        destroyCropper();
        cropInput.value = '';
        if (!nextUrl) {
          img.removeAttribute('src');
          if (placeholder) {
            placeholder.hidden = false;
            placeholder.textContent = defaultPlaceholderText || placeholder.textContent;
          }
          _applyCropToElement(preview, null, null);
          return;
        }
        img.removeAttribute('crossorigin');
        img.src = nextUrl;
        if (placeholder) placeholder.hidden = true;
      };

      const initializeCropper = () => {
        const savedCrop = _safeParseJson(cropInput.value);
        destroyCropper();
        if (placeholder) placeholder.hidden = true;
        cropper = new Cropper(img, {
          // Crops are stored as coordinates; no canvas export needs CORS.
          checkCrossOrigin: false,
          viewMode: 1,
          autoCropArea: 1,
          responsive: true,
          background: false,
          movable: true,
          zoomable: true,
          scalable: false,
          rotatable: false,
          aspectRatio: 4 / 3,
          cropBoxMovable: true,
          cropBoxResizable: true,
          dragMode: 'crop',
          ready() {
            if (placeholder) placeholder.hidden = true;
            applySavedCrop(savedCrop);
          },
          crop() {
            syncPreview();
          },
          zoom() {
            syncPreview();
          }
        });
      };
      img.addEventListener('load', initializeCropper);

      img.addEventListener('error', () => {
        destroyCropper();
        _applyCropToElement(preview, null, null);
        cropInput.value = '';
        if (placeholder) {
          placeholder.hidden = false;
          placeholder.textContent = 'Unable to load image. Check the URL and try again.';
        }
      });

      urlInput.addEventListener('change', (event) => {
        handleUrlChange(event.target.value);
      });
      urlInput.addEventListener('input', (event) => {
        handleUrlChange(event.target.value);
      });

      if (currentUrl) {
        // The image may have loaded before the lazy-loaded library arrived.
        if (img.complete && img.naturalWidth > 0) initializeCropper();
      } else {
        syncPreview();
      }
    });
    };
    if (typeof Cropper !== 'undefined') { doInit(); } else { _loadCropper().then(doInit).catch(() => {}); }
  };

  // Store ToastUI Editor instances for cleanup and form sync
  const toastUIEditors = new Map();

  const _initToastUIEditors = (root, retryCount = 0) => {
    const container = root || document;

    // Find all textareas with data-toast-editor attribute, or skip readonly ones
    const textareas = container.querySelectorAll('textarea[data-toast-editor]:not([readonly])');
    if (!textareas.length) return;

    // ToastUI Editor can be exposed as Editor or toastui.Editor depending on CDN version
    // Wait for library to be available
    const EditorClass = (typeof Editor !== 'undefined') ? Editor : (typeof toastui !== 'undefined' && toastui.Editor) ? toastui.Editor : null;
    if (!EditorClass) {
      // Lazy-load the library, then retry
      if (retryCount === 0) {
        _loadToastUI().then(() => _initToastUIEditors(root, 1)).catch(() => {});
        return;
      }
      // If library not ready yet after load, retry after a short delay (max 10 retries = 1 second)
      if (retryCount < 10) {
        setTimeout(() => _initToastUIEditors(root, retryCount + 1), 100);
      } else {
        console.warn('ToastUI Editor library not available after retries');
      }
      return;
    }
    
    textareas.forEach((textarea) => {
      // Skip if already initialized - check both the dataset flag and if container exists
      if (textarea.dataset.toastEditorInitialized === 'true' || textarea.classList.contains('toast-editor-initialized')) {
        // Ensure textarea stays hidden
        textarea.style.setProperty('display', 'none', 'important');
        // Check if container exists and is still valid
        const existingContainer = textarea.nextElementSibling;
        if (existingContainer && existingContainer.classList.contains('toastui-editor-container')) {
          // Ensure container is visible
          existingContainer.style.setProperty('display', 'block', 'important');
          existingContainer.style.setProperty('visibility', 'visible', 'important');
        }
        return;
      }
      
      // Check if editor container already exists (might happen on re-initialization)
      const existingContainer = textarea.nextElementSibling;
      if (existingContainer && existingContainer.classList.contains('toastui-editor-container')) {
        // Check if container is still in DOM and has a valid parent
        if (!document.body.contains(existingContainer) || !textarea.parentNode) {
          // Container was removed, clean it up and reinitialize
          if (existingContainer._toastEditorObserver) {
            existingContainer._toastEditorObserver.disconnect();
          }
          existingContainer.remove();
        } else {
          // Container exists and is valid, ensure it's visible and mark textarea as initialized
          existingContainer.style.setProperty('display', 'block', 'important');
          existingContainer.style.setProperty('visibility', 'visible', 'important');
          existingContainer.style.setProperty('opacity', '1', 'important');
          textarea.style.setProperty('display', 'none', 'important');
          textarea.dataset.toastEditorInitialized = 'true';
          textarea.classList.add('toast-editor-initialized');
          return;
        }
      }
      
      // Skip if editor instance already exists
      const textareaId = textarea.id || `toast-editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      if (toastUIEditors.has(textareaId)) {
        // Clean up existing instance if textarea was removed and re-added
        const existingEditor = toastUIEditors.get(textareaId);
        if (existingEditor) {
          try {
            // Check if editor's container still exists before destroying
            const editorEl = existingEditor.getRootElement ? existingEditor.getRootElement() : null;
            if (editorEl && document.body.contains(editorEl)) {
              if (existingEditor.destroy) {
                existingEditor.destroy();
              }
            }
          } catch (e) { 
            // Ignore errors during cleanup
          }
        }
        toastUIEditors.delete(textareaId);
      }

      try {
        // Get configuration from data attributes
        const height = textarea.getAttribute('data-editor-height') || '300px';
        const minHeight = textarea.getAttribute('data-editor-min-height') || '200px';
        const editType = textarea.getAttribute('data-editor-mode') || 'wysiwyg';
        const previewStyle = textarea.getAttribute('data-editor-preview') || 'vertical';
        
        // Get initial value from textarea
        const initialValue = textarea.value || '';

        // Create container div for editor
        const editorContainer = document.createElement('div');
        editorContainer.className = 'toastui-editor-container';
        editorContainer.setAttribute('data-toast-editor-wrapper', 'true');
        editorContainer.style.minHeight = minHeight;
        editorContainer.style.width = '100%';
        editorContainer.style.display = 'block';
        editorContainer.style.visibility = 'visible';
        editorContainer.style.opacity = '1';
        
        // Insert container after textarea (BEFORE hiding textarea)
        textarea.parentNode.insertBefore(editorContainer, textarea.nextSibling);
        
        // Add a MutationObserver to prevent the container from being hidden
        // Only observe the container itself, not the body, to avoid conflicts
        const observer = new MutationObserver((mutations) => {
          // Check if container still exists in DOM before manipulating
          if (!document.body.contains(editorContainer) || !textarea.parentNode) {
            observer.disconnect();
            return;
          }
          
          mutations.forEach((mutation) => {
            if (mutation.type === 'attributes' && mutation.attributeName === 'style') {
              // Verify container is still in DOM before checking styles
              if (!document.body.contains(editorContainer)) {
                observer.disconnect();
                return;
              }
              const display = window.getComputedStyle(editorContainer).display;
              const visibility = window.getComputedStyle(editorContainer).visibility;
              if (display === 'none' || visibility === 'hidden') {
                // Only restore if container is still in DOM
                if (document.body.contains(editorContainer)) {
                  editorContainer.style.setProperty('display', 'block', 'important');
                  editorContainer.style.setProperty('visibility', 'visible', 'important');
                }
              }
            }
          });
        });
        observer.observe(editorContainer, { attributes: true, attributeFilter: ['style', 'class'] });
        
        // Store observer reference for cleanup if needed
        editorContainer._toastEditorObserver = observer;

        // Initialize ToastUI Editor in the container
        const editor = new EditorClass({
          el: editorContainer,
          height: height,
          initialEditType: editType,
          previewStyle: previewStyle,
          initialValue: initialValue,
          usageStatistics: false,
          // Defaults to true, which focuses the editor and scrolls it into
          // view on creation -- on a form with several editors that drags the
          // viewport away from the top the moment the page loads.
          autofocus: false
        });

        // Verify editor was created successfully (check for editor instance and container content)
        if (!editor) {
          throw new Error('ToastUI Editor instance not created');
        }
        
        // Wait a tiny bit for editor to render, then verify
        setTimeout(() => {
          // Check if editor has rendered content (various possible class names)
          const hasEditorContent = editorContainer.children.length > 0 || 
                                   editorContainer.querySelector('.toastui-editor') ||
                                   editorContainer.querySelector('[class*="toastui"]') ||
                                   editorContainer.innerHTML.trim().length > 0;
          
          if (!hasEditorContent) {
            console.warn('ToastUI Editor container appears empty after initialization');
            // Don't throw - let it continue, might still work
          }
        }, 50);

        // Store editor instance
        toastUIEditors.set(textareaId, editor);
        textarea.dataset.toastEditorId = textareaId;
        
        // Ensure editor container is visible immediately
        editorContainer.style.setProperty('display', 'block', 'important');
        editorContainer.style.setProperty('visibility', 'visible', 'important');
        editorContainer.style.setProperty('opacity', '1', 'important');
        
        // NOW hide the original textarea after editor is created
        textarea.style.setProperty('display', 'none', 'important');
        textarea.style.setProperty('visibility', 'hidden', 'important');
        textarea.style.setProperty('position', 'absolute', 'important');
        textarea.style.setProperty('left', '-9999px', 'important');
        textarea.setAttribute('aria-hidden', 'true');
        textarea.dataset.toastEditorInitialized = 'true';
        textarea.classList.add('toast-editor-initialized');

        // Sync editor content to textarea on change
        editor.on('change', () => {
          const markdown = editor.getMarkdown();
          textarea.value = markdown;
          // Trigger input event for HTMX and other listeners
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });

        // Also sync on blur for safety
        editor.on('blur', () => {
          const markdown = editor.getMarkdown();
          textarea.value = markdown;
        });

      } catch (e) {
        console.error('ToastUI Editor init error:', e);
        // If editor fails, show textarea again and remove initialization flag
        textarea.style.display = '';
        textarea.dataset.toastEditorInitialized = 'false';
        textarea.classList.remove('toast-editor-initialized');
      }
    });
  };

  const _syncToastUIEditorsToTextareas = (form) => {
    if (!form) return;
    
    // Find all textareas with editors in this form
    const textareas = form.querySelectorAll('textarea[data-toast-editor]');
    textareas.forEach((textarea) => {
      const editorId = textarea.dataset.toastEditorId;
      if (editorId && toastUIEditors.has(editorId)) {
        const editor = toastUIEditors.get(editorId);
        if (editor && editor.getMarkdown) {
          try {
            const markdown = editor.getMarkdown();
            textarea.value = markdown;
          } catch (e) {
            console.error('Error syncing ToastUI Editor:', e);
          }
        }
      }
    });
  };

  // Handle form submissions - sync editors before submit
  const _setupFormSync = () => {
    // Bound to `document`, not `document.body`: redirectTo() replaces the
    // <body> element on every authed page load (outerHTML swap), which
    // destroys any listener bound directly to that node. `document` itself
    // is never replaced, so listeners survive.
    document.addEventListener('submit', function(event) {
      const form = event.target;
      if (form && form.tagName === 'FORM') {
        _syncToastUIEditorsToTextareas(form);
      }
    }, true); // Use capture phase to run before HTMX

    // Also sync before HTMX requests
    document.addEventListener('htmx:configRequest', function(event) {
      const form = event.detail.elt;
      if (form && form.tagName === 'FORM') {
        _syncToastUIEditorsToTextareas(form);
      }
    });
  };

  // In local mock mode there is no GoTrue to talk to. A tiny in-browser
  // client keeps the normal auth-state plumbing working with a fake session,
  // so /auth and /auth/check redirect instead of hanging on getSession().
  const createMockClient = (session) => ({
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } }, error: null }),
      getSession: async () => ({ data: { session }, error: null }),
      getUser: async () => ({ data: { user: session.user }, error: null }),
      signInWithPassword: async () => ({ data: { user: session.user, session }, error: null }),
      signUp: async () => ({ data: { user: session.user, session }, error: null }),
      signOut: async () => ({ error: null })
    }
  });

  function init(supabaseUrl, supabaseKey, mockMode = false) {
    const start = async function () {
      if (isInitialized) return;
      isInitialized = true;
      mockModeEnabled = Boolean(mockMode);
      if (mockModeEnabled) {
        mockSession = {
          access_token: 'mock-auto-token',
          refresh_token: 'mock-refresh-token',
          token_type: 'bearer',
          expires_in: 3600,
          user: { id: 'user-1', email: 'mock-admin@testing.local' }
        };
      }

      // System message visibility control
      (function () {
        const banner = document.getElementById('system-banner');
        if (!banner) return;
        const dismissedKey = 'dismissedSystemMessageId';
        const id = banner.getAttribute('data-id');
        const dismissedId = localStorage.getItem(dismissedKey);
        if (dismissedId === id) {
          banner.remove();
        }
      })();
      // initialize supabase client
      supabaseClient = mockModeEnabled
        ? createMockClient(mockSession)
        : supabase.createClient(supabaseUrl, supabaseKey);
      // This subscription handles only the LIVE auth events. supabase-js
      // also emits INITIAL_SESSION to every subscriber once it finishes
      // initializing (onAuthStateChange fires an async IIFE ->
      // _emitInitialSession -> callback('INITIAL_SESSION', session)), and
      // start() below already dispatches that event itself from an explicit
      // getSession(). Handling it in both places ran the whole INITIAL_SESSION
      // branch twice per page load -- two _syncDiscordToProfile() round-trips
      // and two redirectTo() body swaps of the entire page.
      //
      // start() owns INITIAL_SESSION rather than this subscription because
      // its session comes from a getSession() we await directly, so the
      // event is dispatched exactly once with a known session, independent
      // of when supabase's own emit happens to win the lock. Do not drop
      // the guard and rely on the emit instead: that couples the whole
      // authed-page bootstrap to supabase-js internals.
      supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === 'INITIAL_SESSION') return;
        return _handleAuthStateChange(event, session);
      });

      // add auth token to htmx requests
      // Bound to `document`, not `document.body`: redirectTo() replaces the
      // <body> element on every authed page load (outerHTML swap), which
      // destroys any listener bound directly to that node. `document` itself
      // is never replaced, so listeners survive.
      document.addEventListener("htmx:configRequest", function (event) {
        const authToken = _getAuthToken();
        const refreshToken = _getRefreshToken();
        if (authToken && refreshToken) {
          event.detail.headers["Authorization"] = `Bearer ${authToken}`;
          event.detail.headers["Refresh-Token"] = refreshToken;
        }
      });

      // ...including on htmx's history cache-miss path, which the listener
      // above cannot reach. loadHistoryFromServer builds and sends its own
      // XMLHttpRequest, so no htmx:configRequest is ever fired for it, and
      // the restore arrives at the server signed out however signed in the
      // user is -- util/auth.js then answers a protected route with a body
      // htmx swaps verbatim. The event carries the opened, unsent xhr for
      // exactly this purpose and fires before send(); never preventDefault
      // it, which would stop the request rather than authenticate it.
      document.addEventListener("htmx:historyCacheMiss", function (event) {
        const xhr = event.detail && event.detail.xhr;
        if (!xhr) return;
        const authToken = _getAuthToken();
        const refreshToken = _getRefreshToken();
        if (authToken && refreshToken) {
          xhr.setRequestHeader("Authorization", `Bearer ${authToken}`);
          xhr.setRequestHeader("Refresh-Token", refreshToken);
        }
      });

      // handle htmx errors
      document.addEventListener("htmx:responseError", function (event) {
        _displayError(_extractErrorMessage(event.detail.xhr.response));
      });

      document.addEventListener('htmx:afterRequest', function (evt) {
        if (!_getAuthToken()) return;
        const pathInfo = evt.detail && evt.detail.pathInfo;
        if (!pathInfo || pathInfo.finalRequestPath !== '/lfg/tab/calendar') return;
        renderCalendar();
      });

      // Add handler for htmx:afterSettle
      document.addEventListener('htmx:afterSettle', function(event) {
        const xhr = event.detail && event.detail.xhr;
        if (!xhr) return;
        const authOptional = xhr.getResponseHeader('X-Auth-Optional') === 'true';
        if (authOptional) {
          document.body.setAttribute('data-auth-optional', 'true');
        } else {
          document.body.setAttribute('data-auth-optional', 'false');
        }
      });

      const _initSearchableSelects = (root) => {
        const container = root || document;
        const els = container.querySelectorAll('[data-searchable-select]');
        if (!els.length) return;
        const doInit = () => {
        if (typeof TomSelect !== 'function') return;
        els.forEach((el) => {
          try {
            // Skip if already initialized
            if (el.tomselect) return;
            new TomSelect(el, {
              create: false,
              maxOptions: null,
              placeholder: 'Type to search...',
              allowEmptyOption: false,
              dropdownParent: 'body',
              controlInput: '<input type="text" autocomplete="off" size="1" />',
              render: {
                optgroup_header: function(data, escape) {
                  return '<div class="optgroup-header">' + escape(data.label) + '</div>';
                }
              }
            });
          } catch (e) { console.error('Tom Select init error:', e); }
        });
        };
        if (typeof TomSelect === 'function') { doInit(); } else { _loadTomSelect().then(doInit).catch(() => {}); }
      };

      const _initNavForm = (root) => {
        const container = root || document;
        const form = container.querySelector('#nav-form');
        if (!form || form.dataset.navFormInit === 'true') return;

        const typeSelect = form.querySelector('#type');
        const urlField = form.querySelector('#url-field');
        const pageField = form.querySelector('#page-field');
        const urlInput = form.querySelector('#url');
        const pageSelect = form.querySelector('#page_id');

        if (!typeSelect || !urlField || !pageField || !urlInput || !pageSelect) return;

        const toggleFields = () => {
          const type = typeSelect.value;
          if (type === 'link') {
            urlField.style.display = 'block';
            pageField.style.display = 'none';
            urlInput.required = true;
            pageSelect.required = false;
          } else if (type === 'page') {
            urlField.style.display = 'none';
            pageField.style.display = 'block';
            urlInput.required = false;
            pageSelect.required = true;
          } else {
            urlField.style.display = 'none';
            pageField.style.display = 'none';
            urlInput.required = false;
            pageSelect.required = false;
          }
        };

        typeSelect.addEventListener('change', toggleFields);
        toggleFields();
        form.dataset.navFormInit = 'true';
      };

      // Bound to `document`, not `document.body`: redirectTo() replaces the
      // <body> element on every authed page load (outerHTML swap), which
      // destroys any listener bound directly to that node. `document` itself
      // is never replaced, so listeners survive.
      document.addEventListener('htmx:afterSwap', function(evt) {
        // Handle character search results visibility
        const targetEl = evt.detail && evt.detail.target;
        if (targetEl && targetEl.id === 'characterSearchResults') {
          targetEl.classList.remove('is-hidden');
          setTimeout(() => {
            targetEl.classList.add('is-hidden');
          }, 10000);
        }
        // For hx-swap="outerHTML" the swapped-out target is detached by the time this
        // runs, so scoping to it searches a node that is no longer in the document and
        // every initializer below silently no-ops. Fall back to a full-document scan in
        // that case; keep the cheap scoped path for normal swaps.
        const swapRoot = (targetEl && targetEl.isConnected) ? targetEl : document;
        // Initialize tooltips after swaps (for boosted navs and partial swaps)
        _initTooltips(swapRoot);
        // Initialize searchable selects after swaps
        _initSearchableSelects(swapRoot);
        // Initialize nav form toggle behavior after swaps
        _initNavForm(swapRoot);
        // Initialize profile image cropper when swapping in profile form
        _initImageCroppers(swapRoot);
        // Apply saved crop styles on swapped content
        _applySavedCrops(swapRoot);
        // Initialize ToastUI editors after swaps
        // Use a delay to ensure DOM is fully settled after swap and auth redirects
        setTimeout(() => {
          // Recompute rather than closing over swapRoot: targetEl can still be
          // connected at afterSwap time and be detached by a FOLLOW-UP swap
          // inside these 150ms, which would restore the very no-op the
          // isConnected guard exists to prevent.
          const lateRoot = (targetEl && targetEl.isConnected) ? targetEl : document;
          _initToastUIEditors(lateRoot);
        }, 150);
      });

      // Delegated handler: copy a deep link to a section anchor to the clipboard.
      // Survives htmx hx-boost swaps because it is bound once to the document.
      document.addEventListener('click', function(event) {
        const trigger = event.target.closest('[data-anchor-copy]');
        if (!trigger) return;
        event.preventDefault();
        const hash = (trigger.getAttribute('href') || '').replace(/^#/, '');
        const closestWithId = trigger.closest('[id]');
        const id = hash || (closestWithId && closestWithId.id);
        if (!id) return;
        const url = window.location.origin + window.location.pathname + '#' + id;
        try {
          history.replaceState(null, '', '#' + id);
        } catch (_) { /* ignore history failures */ }
        _copyToClipboard(url)
          .then(function () {
            _displayNotification('success', 'Link copied to clipboard');
          })
          .catch(function () {
            _displayNotification('warning', 'Could not copy — copy the link from the address bar');
          });
      });

      // Setup form sync for ToastUI editors
      _setupFormSync();

      // trigger initial session handling immediately
      const { data: { session } } = await supabaseClient.auth.getSession();
      await _handleAuthStateChange('INITIAL_SESSION', session);

      // Initialize UI components after auth check completes
      // Use a function that can be called after HTMX swaps
      const initializeUIComponents = (root = document) => {
        // Initialize any tooltips present
        _initTooltips(root);
        // Initialize any searchable selects present
        _initSearchableSelects(root);
        // Initialize nav form toggle behavior
        _initNavForm(root);
        // Initialize any image croppers if present
        _initImageCroppers(root);
        // Apply any persisted crop marks
        _applySavedCrops(root);
        // Initialize any ToastUI editors present
        // Use a small delay to ensure ToastUI Editor library is fully loaded
        setTimeout(() => {
          _initToastUIEditors(root);
        }, 100);
      };

      // Initialize on initial load (after auth check)
      initializeUIComponents();
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
      return;
    }

    start();
  }

  // ---------------------------------------------------------------------
  // In-flight boosted navigations.
  //
  // htmx's boosted links move the page WITHOUT a page load, and they write
  // window.location only once the swap COMPLETES. So reading the location
  // cannot see a click whose response is still on the wire -- and that is
  // precisely the case the deferred post-load refresh below has to avoid
  // stomping on. htmx marks every boosted request with `detail.boosted` and
  // fires htmx:beforeRequest while the click is still being handled, which is
  // the earliest observable "the user is leaving this page" signal there is.
  //
  // Pendency is read off the XHR's own readyState rather than tracked with a
  // matching htmx:afterRequest listener, because a boosted request's element
  // can be detached by an unrelated body swap before its afterRequest fires,
  // and an event dispatched on a detached node never reaches `document`. That
  // would leave a counter stuck above zero and silently disable the refresh
  // for the life of the page. readyState cannot get stuck.
  //
  // Registered at module scope, not inside start(): app.js is a deferred
  // script, so this runs before DOMContentLoaded -- before htmx processes the
  // document and before any click is possible. Bound to `document` for the
  // usual reason: redirectTo() replaces <body> wholesale.
  let _boostedNavXhrs = [];
  const _isPendingXhr = (xhr) => !!xhr && xhr.readyState !== XMLHttpRequest.DONE;

  document.addEventListener('htmx:beforeRequest', function (event) {
    if (!event.detail || !event.detail.boosted) return;
    // Prune on write as well as on read so this cannot grow unbounded.
    _boostedNavXhrs = _boostedNavXhrs.filter(_isPendingXhr);
    _boostedNavXhrs.push(event.detail.xhr);
  });

  function _boostedNavigationInFlight() {
    _boostedNavXhrs = _boostedNavXhrs.filter(_isPendingXhr);
    return _boostedNavXhrs.length > 0;
  }

  // Only honor same-origin, in-app paths ("/foo"). Reject protocol-relative
  // ("//evil.com"), absolute ("https://evil.com"), and backslash-prefixed
  // values so a crafted ?r= cannot redirect the user off-site. Stricter than
  // the server-side isSameOriginPath check (which loosely accepts
  // "/\evil.com") -- do not relax this to match it.
  function _isSafeInAppPath(url) {
    return !!url && url[0] === '/' && url[1] !== '/' && url[1] !== '\\';
  }

  // The consent page runs on whatever supabase-js the CDN served; an older
  // build has no auth.oauth, and failing loudly beats a page that never loads.
  function _oauthApi() {
    const api = supabaseClient && supabaseClient.auth && supabaseClient.auth.oauth;
    if (!api) {
      // userFacing marks this message as safe to show verbatim -- unlike a
      // raw network/library error, it names no internals.
      const err = new Error('This page could not load the sign-in library. Please reload and try again.');
      err.userFacing = true;
      throw err;
    }
    return api;
  }

  function redirectTo(url) {
    const token = _getAuthToken();
    const refresh = _getRefreshToken();
    const headers = { 'redirect-to': url };
    if (token && refresh) {
      headers['Authorization'] = `Bearer ${token}`;
      headers['Refresh-Token'] = refresh;
    }
    // Update the address bar synchronously, before the swap settles, so it
    // never diverges from what's rendered. Use replaceState (never
    // pushState) so Back can't land on /auth/check and re-trigger the
    // bounce. This must not be deferred into the ajax completion callback:
    // if the swap fails, an already-updated URL means a reload retries the
    // intended target, whereas deferring the write would leave the user
    // stuck at /auth/check -- exactly the trap being fixed.
    if (_isSafeInAppPath(url)) {
      history.replaceState(null, '', url);
    }
    // Use swap: 'outerHTML' to ensure proper body replacement
    htmx.ajax('GET', url, { target: 'body', swap: 'outerHTML', headers });
  }

  function getRedirectUrl() {
    const url = new URL(window.location.href);
    const r = url.searchParams.get('r');
    if (!_isSafeInAppPath(r)) {
      return null;
    }
    return r;
  }

  function getReturnUrl() {
    let returnUrl = getRedirectUrl();
    if (returnUrl && (returnUrl.startsWith('/auth') || returnUrl === '/')) {
      returnUrl = null;
    }
    return returnUrl ? `/auth?r=${encodeURIComponent(returnUrl)}` : '/auth';
  }

  async function _handleAuthStateChange(event, session) {
    if (event === 'INITIAL_SESSION') {
      // Handle initial session deterministically
      if (session) {
        if (_getAuthToken() !== session.access_token) {
          _setTokens(session.access_token, session.refresh_token);
        }
        const onAuthPage = window.location.pathname.startsWith('/auth');
        const redirectParam = getRedirectUrl();
        await _syncDiscordToProfile();
        // Only redirect if we're on an auth page or an explicit return URL is present
        if (onAuthPage) {
          redirectTo(redirectParam || '/');
        } else if (redirectParam) {
          redirectTo(redirectParam);
        } else {
          // Refresh the current page with auth headers so server can render authed view
          const current = window.location.pathname + window.location.search;
          // Use a small delay to ensure any editors are initialized first, then redirect
          setTimeout(() => {
            // A boosted navigation can move the user to a different page
            // during this delay without a real page load, leaving this timer
            // pending. Bail if that has happened, so we don't drag the user
            // back to a page they already left. TWO reads are needed, and
            // they cover different halves of the same window:
            //
            //   - the location, for a boosted navigation that has already
            //     COMPLETED (43c6120's guard);
            //   - _boostedNavigationInFlight(), for one that is still on the
            //     wire. window.location is not written until the swap
            //     completes, so the location read is blind to a click made
            //     inside this window whose response has not come back yet --
            //     and that is the common case, not a corner: 14 of 60 natural
            //     clicks straight after load, no network shaping at all.
            //     redirectTo(current) would go out, its response would land
            //     after the boosted swap, and the user would be left with the
            //     address bar on the new page and the body on the old one.
            //
            // Nothing is lost by bailing. Boosted requests carry the
            // Authorization header (the htmx:configRequest listener in
            // start()), so the page the user navigated to is already the
            // authed render this refresh exists to produce.
            //
            // Do not simplify this to an unconditional redirectTo(current) --
            // and do not simplify it to an unconditional return either: a
            // plain page load carries no Authorization header, so without
            // this refresh a signed-in user is left looking at the guest
            // render of the page they actually loaded.
            const now = window.location.pathname + window.location.search;
            if (now !== current || _boostedNavigationInFlight()) return;
            redirectTo(current);
          }, 100);
        }
      } else {
        _clearTokens();

        const authOptional = document.body.getAttribute('data-auth-optional') === 'true';
        if (!authOptional) {
          let returnUrl = getReturnUrl();
          await _syncDiscordToProfile();
          redirectTo(returnUrl);
        }
      }
    } else if (event === 'SIGNED_IN') {
      // handle sign in event
      if (session && _getAuthToken() !== session.access_token) {
        _setTokens(session.access_token, session.refresh_token);
        await _syncDiscordToProfile();
        const onAuthPage = window.location.pathname.startsWith('/auth');
        const redirectParam = getRedirectUrl();
        if (onAuthPage) {
          redirectTo(redirectParam || '/');
        } else if (redirectParam) {
          redirectTo(redirectParam);
        } else {
          const current = window.location.pathname + window.location.search;
          redirectTo(current);
        }
      }
    } else if (event === 'SIGNED_OUT') {
      let returnUrl = getReturnUrl();

      // handle sign out event
      _clearTokens();
      window.location.href = returnUrl;
    } else if (event === 'PASSWORD_RECOVERY') {
      // handle password recovery event
    } else if (event === 'TOKEN_REFRESHED') {
      // handle token refreshed event
      _setTokens(session.access_token, session.refresh_token);
    } else if (event === 'USER_UPDATED') {
      // user identity may have changed; attempt to sync discord id to profile
      await _syncDiscordToProfile();
    }
  }

  async function _syncDiscordToProfile() {
    try {
      const { data: userData, error } = await supabaseClient.auth.getUser();
      if (error) return;
      const user = userData?.user;
      if (!user) return;
      const discordIdentity = (user.identities || []).find((i) => i.provider === 'discord');
      const identityData = discordIdentity?.identity_data || {};
      const discordId = identityData.sub || identityData.id || null;
      const discordEmail = identityData.email || null;
      const authToken = _getAuthToken();
      const refreshToken = _getRefreshToken();
      if (discordId && authToken && refreshToken) {
        await fetch('/profile/discord/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`,
            'Refresh-Token': `${refreshToken}`
          },
          body: JSON.stringify({ discord_id: discordId, discord_email: discordEmail })
        });
      }
    } catch (e) {
      // noop
    }
  }

  const signIn = async (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    const form = document.getElementById('sign-in');
    const formData = new FormData(form);
    const email = formData.get('email');
    const password = formData.get('password');

    try {
      _toggleFormLoading(form, true);
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      _setTokens(data.session.access_token, data.session.refresh_token);
    } catch (error) {
      _reportAuthError('signInWithPassword failed', error);
      _toggleFormLoading(form, false);
    }
  };

  const signUp = async (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    const form = document.getElementById('sign-up');
    const formData = new FormData(form);
    const email = formData.get('email');
    const password = formData.get('password');

    try {
      _toggleFormLoading(form, true);
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const { data, error } = await supabaseClient.auth.signUp({ email, password });
      if (error) throw error;

      const message = 'Please verify your email address to continue.';
      htmx.swap(form, `<div class="notification is-info">${message}</div>`, { swapStyle: 'innerHTML' });
    } catch (error) {
      _reportAuthError('signUp failed', error);
      _toggleFormLoading(form, false);
    }
  };

  const sendSignInLink = async (event) => {
    const form = document.getElementById('sign-in');
    const formData = new FormData(form);
    const email = formData.get('email');
    if (!email) {
      _displayError('Email is required');
      return;
    }

    try {
      _toggleFormLoading(form, true);
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const { error } = await supabaseClient.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: `${window.location.origin}/auth/check` }
      });
      if (error) throw error;
      const message = 'Check your email for a magic link to sign in.';
      htmx.swap('#sign-in', `<div class="notification is-info">${message}</div>`, { swapStyle: 'innerHTML' });
    } catch (error) {
      _reportAuthError('sendSignInLink failed', error);
      _toggleFormLoading(form, false);
    }
  };

  const sendSignUpLink = async (event) => {
    const form = document.getElementById('sign-up');
    const formData = new FormData(form);
    const email = formData.get('email');
    if (!email) {
      _displayError('Email is required');
      return;
    }

    try {
      _toggleFormLoading(form, true);
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const { error } = await supabaseClient.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: `${window.location.origin}/auth/check` }
      });
      if (error) throw error;

      const message = 'Please check your email for a magic link to continue.';
      htmx.swap('#sign-up', `<div class="notification is-info">${message}</div>`, { swapStyle: 'innerHTML' });
    } catch (error) {
      _reportAuthError('sendSignUpLink failed', error);
      _toggleFormLoading(form, false);
    }
  };

  const signOut = async () => {
    try {
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const { error } = await supabaseClient.auth.signOut('global');
      if (error) throw error;
    } catch (error) {
      _reportAuthError('signOut failed', error);
    }
  };

  const signInWithDiscord = async () => {
    try {
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const r = getRedirectUrl();
      const redirectTo = r
        ? `${window.location.origin}/auth/check?r=${encodeURIComponent(r)}`
        : `${window.location.origin}/auth/check`;
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'discord',
        options: { redirectTo, scopes: 'identify email' }
      });
      if (error) throw error;
    } catch (error) {
      _reportAuthError('signInWithDiscord failed', error);
    }
  };

  const signUpWithDiscord = async () => {
    try {
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const r = getRedirectUrl();
      const redirectTo = r
        ? `${window.location.origin}/auth/check?r=${encodeURIComponent(r)}`
        : `${window.location.origin}/auth/check`;
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'discord',
        options: { redirectTo, scopes: 'identify email' }
      });
      if (error) throw error;
    } catch (error) {
      _reportAuthError('signUpWithDiscord failed', error);
    }
  };

  const linkDiscord = async () => {
    try {
      if (!supabaseClient) {
        throw new Error('Auth client did not initialize. Reload the page and check the browser console.');
      }
      const redirectTo = `${window.location.origin}/auth/check?r=${encodeURIComponent('/profile')}`
      const { error } = await supabaseClient.auth.linkIdentity({
        provider: 'discord',
        options: { redirectTo, scopes: 'identify email' }
      });
      if (error) throw error;
    } catch (error) {
      _reportAuthError('linkDiscord failed', error);
    }
  };

  const unlinkDiscord = async () => {
    try {
      // Best-effort clear on server. Unlinking identity may require identity id; handle DB clear regardless.
      const authToken = _getAuthToken();
      const refreshToken = _getRefreshToken();
      await fetch('/profile/discord/clear', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${authToken}`,
          'Refresh-Token': `${refreshToken}`
        }
      });
    } catch (error) {
      _displayError(error.message);
    }
  };

  // UI helpers
  const copyToClipboard = async (text, evt) => {
    try {
      await navigator.clipboard.writeText(text);
      const button = evt && evt.target ? evt.target.closest('button') : null;
      if (button) {
        const original = button.innerHTML;
        button.innerHTML = '<span class="icon"><i class="fas fa-check"></i></span><span>Copied!</span>';
        htmx.removeClass(button, 'is-success');
        htmx.toggleClass(button, 'is-info');
        setTimeout(() => {
          button.innerHTML = original;
          htmx.removeClass(button, 'is-info');
          htmx.toggleClass(button, 'is-success');
        }, 2000);
      }
    } catch (e) {
      _displayError('Failed to copy to clipboard');
    }
  };

  const renderCalendar = () => {
    const calendarEl = htmx.find('#calendar');
    if (!calendarEl) return;
    const doRender = () => {
      if (typeof FullCalendar === 'undefined') return;
      calendar = new FullCalendar.Calendar(calendarEl, {
        initialView: 'dayGridMonth',
        headerToolbar: {
          left: 'prev,next',
          center: 'title',
          right: 'dayGridMonth,dayGridWeek'
        },
        eventClick: function (info) {
          info.jsEvent.preventDefault();
          const event = info.event;
          const url = `/lfg/${event.id}`;
          htmx.ajax('GET', url, { target: 'body', headers: { 'x-calendar': 1 } });
        },
        events: async () => {
          // fetch events
          const r = await fetch('/lfg/events/all', {
            headers: {
              'Authorization': `Bearer ${_getAuthToken()}`,
              'Refresh-Token': `${_getRefreshToken()}`
            }
          })
            .then(response => response.json())
            .catch(error => {
              _displayError('Failed to load events');
              console.error('Error fetching events:', error);
              return [];
            });
          return r;
        }
      });
      calendar.render();
    };
    if (typeof FullCalendar !== 'undefined') { doRender(); } else { _loadFullCalendar().then(doRender).catch(() => {}); }
  };

  return {
    init,
    getSupabaseClient: () => supabaseClient || null,
    showToast: (message, { type = 'info', action } = {}) => _displayNotification(type, message, { action }),
    initTooltips: (root) => { try { _initTooltips(root); } catch (e) { /* noop */ } },
    // Tippy appends its popper to document.body, so a tooltip showing when its
    // element is replaced would stay on screen; call this before re-rendering.
    destroyTooltips: (root) => {
      (root || document).querySelectorAll('[data-tooltip-markdown]').forEach((el) => {
        if (el._tippy) el._tippy.destroy();
      });
    },
    dismissSystemMessage: (id) => {
      try {
        localStorage.setItem('dismissedSystemMessageId', id);
      } catch (e) { /* noop */ }
      const el = document.getElementById('system-banner');
      if (el) el.remove();
    },
    checkSessionNow: async () => {
      if (!supabaseClient) return;
      if (mockModeEnabled) return _handleAuthStateChange('INITIAL_SESSION', mockSession);
      await supabaseClient.auth.getSession();
    },
    signIn,
    signUp,
    sendSignInLink,
    sendSignUpLink,
    signOut,
    renderCalendar,
    signInWithDiscord,
    signUpWithDiscord,
    linkDiscord,
    unlinkDiscord,
    copyToClipboard,
    getBrowserInfo: _getBrowserInfo,
    getConsoleLog: _getConsoleLog,
    captureScreenshot: _captureScreenshot,
    submitFeedback: _submitFeedback,
    oauth: {
      getAuthorizationDetails: (id) => _oauthApi().getAuthorizationDetails(id),
      approveAuthorization: (id) => _oauthApi().approveAuthorization(id, { skipBrowserRedirect: true }),
      denyAuthorization: (id) => _oauthApi().denyAuthorization(id, { skipBrowserRedirect: true })
    }
  };
})(document, supabase, htmx);
