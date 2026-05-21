/**
 * Nine Dots Task Cognitive Experiment (Vanilla JS + jsPsych Integration)
 * 
 * Features:
 * - Group selection (Control, Inertia, Mirror)
 * - Fullscreen mode safety and prompt
 * - Participant ID generation & collection
 * - Comprehensive browser/device metadata recording
 * - Multiple-choice Attention check with graceful retry and delay
 * - Custom drawing canvas responsive to viewport dimensions
 * - Adjustable parameter settings HUD (key 'Y') + grid overlay (key 'Y' submenu)
 * - Saved trial list and detailed survey step answers
 * - Downloadable local CSV and JSON results with Matlab-compatible prefixes
 * - Downloadable final PNG solution drawing
 * - Data propagation to jsPsych DataPipe endpoint via fetch base64 request
 * - Settle graceful error handling with intuitive fallback systems
 */

document.addEventListener('DOMContentLoaded', () => {
  // --- Initialization & Setup ---
  let jsPsych;
  try {
    jsPsych = initJsPsych();
  } catch (err) {
    console.error("Failed to initialize jsPsych through initJsPsych. Falling back to manual helper initialization.", err);
    jsPsych = {
      randomization: {
        randomID: (len = 8) => Math.random().toString(36).substring(2, 2 + len).toUpperCase()
      }
    };
  }

  // Generate Unique Participant Profile
  const participantID = jsPsych.randomization ? jsPsych.randomization.randomID(10) : 'P_' + Math.random().toString(36).substr(2, 9).toUpperCase();
  const rawMetadata = collectBrowserMetadata();

  // App Global State Container
  const state = {
    appState: 'SELECT', // 'SELECT' | 'ATTENTION_CHECK' | 'TRAINING' | 'INSTRUCTION' | 'TASK' | 'TIMEOUT_INFO' | 'SURVEY' | 'FINISHED' | 'EXPORT'
    finishReason: null, // 'TIMEOUT' | 'EARLY'
    taskStartTime: null,
    elapsedTime: 0, // in seconds
    timerInterval: null,
    trainingStep: 1,
    surveyStep: 0,
    surveyAnswers: {
      solvedBefore: null,
      insight: null,
      Удовольствие: 50,
      Удивление: 50,
      Внезапность: 50,
      Облегчение: 50,
      Уверенность: 50,
      Драйв: 50,
      gender: null,
      age: ""
    },
    selectedGroup: 'CONTROL', // 'CONTROL' | 'INERTIA' | 'MIRROR'
    allTrials: [],
    currentTrialNumber: 1,
    isLocked: false,
    showSettings: false,
    attentionPassed: false,
    attentionAttempts: 0,

    // Inertia Parameters
    inertiaStep: 5,
    inertiaInc: 0.20,
    inertiaSmoothing: 0.50,

    // Mirror Parameters
    mirrorSize: 580,
    mirrorThickness: 100, // Active zone border width
    mirrorDuration: 350, // ms control inversion timeframe
    mirrorVisible: false,
    showGrid: false
  };

  // Tracking drawing timing with Performance.now()
  let trialStartTimeMs = 0;
  let firstStrokeStartTimeMs = 0;
  let strokeStartTimeMs = 0;
  let lastStrokeEndTimeMs = 0;

  // Drawing Canvas Local Variables
  const canvas = document.getElementById('experiment-canvas');
  const ctx = canvas.getContext('2d');
  
  let isDrawing = false;
  let currentStrokePoints = []; // List of {x, y, t, isInverted} points
  
  // Virtual positioning references
  let lastActualPos = null;
  let lastVirtualPos = null;

  // Inertia values
  let cumulativeDistance = 0;
  let currentSensitivity = 1.0;
  let lastDelta = { dx: 0, dy: 0 };

  // Mirror control flag
  let inversionEndTime = 0;

  // Fixed Dimensions Constants
  const NINE_DOTS_SPACING = 116;
  const NINE_DOTS_PADDING = 50;
  const NINE_DOTS_SIZE = NINE_DOTS_SPACING * 2 + NINE_DOTS_PADDING * 2; // 332px
  const DOT_RADIUS = 23.5;
  const BRUSH_COLOR = '#ff0000';
  const BRUSH_WIDTH = 4;

  // --- Browser Metadata Gathering ---
  function collectBrowserMetadata() {
    try {
      return {
        id: participantID,
        userAgent: navigator.userAgent,
        language: navigator.language || navigator.userLanguage,
        screenSize: `${window.screen.width}x${window.screen.height}`,
        viewportSize: `${window.innerWidth}x${window.innerHeight}`,
        devicePixelRatio: window.devicePixelRatio || 1,
        platform: navigator.platform || 'unknown',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown',
        timestamp: new Date().toISOString()
      };
    } catch (e) {
      return { id: participantID, userAgent: 'error', error: e.message };
    }
  }

  // --- Fullscreen Manager ---
  function checkFullscreen() {
    const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
    const overlay = document.getElementById('fullscreen-prompt-banner');
    if (overlay) {
      if (isFull) {
        overlay.classList.add('hidden');
      } else {
        overlay.classList.remove('hidden');
      }
    }
    return isFull;
  }

  document.addEventListener('fullscreenchange', checkFullscreen);
  document.addEventListener('webkitfullscreenchange', checkFullscreen);
  document.addEventListener('mozfullscreenchange', checkFullscreen);
  document.addEventListener('MSFullscreenChange', checkFullscreen);

  const requestFullscreenBtn = document.getElementById('request-fullscreen-btn');
  if (requestFullscreenBtn) {
    requestFullscreenBtn.addEventListener('click', enterFullscreen);
  }

  function enterFullscreen() {
    try {
      const docEl = document.documentElement;
      if (docEl.requestFullscreen) docEl.requestFullscreen();
      else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
      else if (docEl.mozRequestFullScreen) docEl.mozRequestFullScreen();
      else if (docEl.msRequestFullscreen) docEl.msRequestFullscreen();
    } catch (err) {
      showNotice("Не удалось войти в полноэкранный режим. Попробуйте нажать F11.", "error");
    }
  }

  // --- Keyboard Shortcuts & HUD Handler ---
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();

    // Toggle fullscreen with F
    if (key === 'f') {
      if (!document.fullscreenElement) {
        enterFullscreen();
      } else {
        document.exitFullscreen();
      }
      return;
    }

    // Settings panel with Y
    if (key === 'y') {
      state.showSettings = !state.showSettings;
      renderSettingsHUDs();
      return;
    }

    // Spacebar on Survey Intro (Step 0)
    if (state.appState === 'SURVEY' && state.surveyStep === 0) {
      if (key === ' ' || e.code === 'Space') {
        e.preventDefault();
        state.surveyStep = 1;
        renderSurveyUI();
      }
      return;
    }

    // Key E on FINISHED page
    if (state.appState === 'FINISHED') {
      if (key === 'e') {
        state.appState = 'EXPORT';
        renderActiveScreen();
      }
      return;
    }

    // Key R to restart drawing inside training or trials
    if (state.appState === 'TRAINING') {
      if (key === 'r') {
        currentStrokePoints = [];
        redrawCanvas();
      }
      return;
    }

    if (state.appState === 'TASK') {
      if (key === 'r') {
        // Increment trial of failed attempts
        registerTrialRecord();
        state.currentTrialNumber += 1;
        state.isLocked = false;
        
        trialStartTimeMs = performance.now();
        currentStrokePoints = [];
        cumulativeDistance = 0;
        currentSensitivity = 1.0;
        inversionEndTime = 0;
        
        hideTaskLockButtons();
        redrawCanvas();
        updateHUDStats();
      } else if (key === 't') {
        // Quick bypass to survey if intended
        registerTrialRecord();
        state.finishReason = 'EARLY';
        state.elapsedTime = Math.round((performance.now() - state.taskStartTime) / 1000);
        state.appState = 'SURVEY';
        clearInterval(state.timerInterval);
        renderActiveScreen();
      }
    }
  });

  // --- Screens Routing and Rendering ---
  function renderActiveScreen() {
    // Hide all screen components first
    const screens = ['screen-select', 'screen-attention', 'screen-training-hud', 'screen-instruction', 'screen-timeout-info', 'screen-survey', 'screen-finished', 'screen-export', 'canvas-container'];
    screens.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });

    // Make custom canvas pointer adjustment
    document.body.classList.remove('cursor-none-custom');

    switch (state.appState) {
      case 'SELECT':
        document.getElementById('screen-select').classList.remove('hidden');
        break;

      case 'ATTENTION_CHECK':
        renderAttentionCheckUI();
        break;

      case 'TRAINING':
        document.getElementById('canvas-container').classList.remove('hidden');
        document.getElementById('screen-training-hud').classList.remove('hidden');
        if (state.selectedGroup !== 'CONTROL') document.body.classList.add('cursor-none-custom');
        startDrawingSystem();
        break;

      case 'INSTRUCTION':
        document.getElementById('screen-instruction').classList.remove('hidden');
        break;

      case 'TASK':
        document.getElementById('canvas-container').classList.remove('hidden');
        if (state.selectedGroup !== 'CONTROL') document.body.classList.add('cursor-none-custom');
        trialStartTimeMs = performance.now();
        startDrawingSystem();
        break;

      case 'TIMEOUT_INFO':
        document.getElementById('screen-timeout-info').classList.remove('hidden');
        break;

      case 'SURVEY':
        renderSurveyUI();
        break;

      case 'FINISHED':
        document.getElementById('screen-finished').classList.remove('hidden');
        break;

      case 'EXPORT':
        renderExportUI();
        break;
    }

    renderSettingsHUDs();
    checkFullscreen();
  }

  // Initialize Group Choice clickers
  document.querySelectorAll('.group-btn-selector').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const card = e.currentTarget;
      state.selectedGroup = card.getAttribute('data-group');
      state.appState = 'ATTENTION_CHECK';
      renderActiveScreen();
    });
  });

  // --- Attention Check Logic ---
  function renderAttentionCheckUI() {
    const space = document.getElementById('screen-attention');
    space.classList.remove('hidden');
    space.innerHTML = `
      <div class="bg-white p-10 max-w-2xl w-full mx-auto rounded-3xl border-2 border-gray-100 shadow-2xl text-center fade-in">
        <div class="w-20 h-20 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-8">
          <svg class="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
          </svg>
        </div>
        <h2 class="text-3xl font-extrabold text-gray-900 mb-6 font-display-custom">Проверка устойчивости внимания</h2>
        <p class="text-lg text-gray-600 mb-8 leading-relaxed">
          Внимательно прочитайте условие ниже! Для подтверждения вашей концентрации и продолжения исследований, пожалуйста, выберите вариант <strong>№4 («Я читаю все инструкции очень внимательно»)</strong> в списке ответов.
        </p>
        
        <div class="space-y-3 text-left max-w-md mx-auto mb-10" id="attention-options">
          <button data-index="1" class="w-full text-left py-4 px-6 rounded-xl border-2 border-gray-100 hover:border-blue-400 font-semibold text-gray-700 bg-gray-50 hover:bg-blue-50/50 transition-all">
            1. Я просто кликаю наугад
          </button>
          <button data-index="2" class="w-full text-left py-4 px-6 rounded-xl border-2 border-gray-100 hover:border-blue-400 font-semibold text-gray-700 bg-gray-50 hover:bg-blue-50/50 transition-all">
            2. Я решаю задачу в уме
          </button>
          <button data-index="3" class="w-full text-left py-4 px-6 rounded-xl border-2 border-gray-100 hover:border-blue-400 font-semibold text-gray-700 bg-gray-50 hover:bg-blue-50/50 transition-all">
            3. Я не хочу проходить тест
          </button>
          <button data-index="4" class="w-full text-left py-4 px-6 rounded-xl border-2 border-gray-100 hover:border-blue-400 font-semibold text-gray-700 bg-gray-50 hover:bg-blue-50/50 transition-all">
            4. Я читаю все инструкции очень внимательно
          </button>
          <button data-index="5" class="w-full text-left py-4 px-6 rounded-xl border-2 border-gray-100 hover:border-blue-400 font-semibold text-gray-700 bg-gray-50 hover:bg-blue-50/50 transition-all">
            5. Ни один из вариантов не подходит
          </button>
        </div>
        <div id="attention-feedback-msg" class="text-sm font-bold text-red-500 h-6"></div>
      </div>
    `;

    // Click handler for options
    document.querySelectorAll('#attention-options button').forEach(button => {
      button.addEventListener('click', (e) => {
        const idx = e.currentTarget.getAttribute('data-index');
        
        // Block consecutive clicks with tiny debounce
        if (state.attentionPassed) return;

        if (idx === "4") {
          state.attentionPassed = true;
          state.attentionAttempts += 1;
          const msg = document.getElementById('attention-feedback-msg');
          msg.className = "text-sm font-bold text-emerald-500";
          msg.innerText = "Проверено! Переходим к обучению...";
          
          setTimeout(() => {
            state.appState = 'TRAINING';
            state.trainingStep = 1;
            renderActiveScreen();
          }, 1200);
        } else {
          state.attentionAttempts += 1;
          const msg = document.getElementById('attention-feedback-msg');
          msg.className = "text-sm font-bold text-red-500";
          msg.innerText = "Ответ неверный. Пожалуйста, будьте внимательны.";
          
          // Ripple fail decoration
          e.currentTarget.classList.add('border-red-500', 'bg-red-50/50', 'text-red-700');
          
          // Lock options briefly to prevent frantic spam clicking
          document.querySelectorAll('#attention-options button').forEach(b => b.setAttribute('disabled', 'true'));
          
          setTimeout(() => {
            document.querySelectorAll('#attention-options button').forEach(b => {
              b.removeAttribute('disabled');
              b.classList.remove('border-red-500', 'bg-red-50/50', 'text-red-700');
            });
            msg.innerText = "";
          }, 2000);
        }
      });
    });
  }

  // --- Instruction Continue click ---
  const startTaskBtn = document.getElementById('start-task-btn');
  if (startTaskBtn) {
    startTaskBtn.addEventListener('click', () => {
      state.isLocked = false;
      state.taskStartTime = performance.now();
      trialStartTimeMs = performance.now();
      state.elapsedTime = 0;
      
      // Start 15-minute game count-down timer
      state.timerInterval = setInterval(() => {
        const timeDiffSec = Math.floor((performance.now() - state.taskStartTime) / 1000);
        state.elapsedTime = timeDiffSec;
        updateHUDStats();

        if (timeDiffSec >= 900) { // 15 mins
          clearInterval(state.timerInterval);
          registerTrialRecord();
          state.finishReason = 'TIMEOUT';
          state.appState = 'TIMEOUT_INFO';
          renderActiveScreen();
        }
      }, 1000);

      state.appState = 'TASK';
      renderActiveScreen();
    });
  }

  // --- Timeout redirection ---
  const timeoutSurveyButton = document.getElementById('timeout-survey-btn');
  if (timeoutSurveyButton) {
    timeoutSurveyButton.addEventListener('click', () => {
      state.appState = 'SURVEY';
      state.surveyStep = 0;
      renderActiveScreen();
    });
  }

  // --- Canvas Coordinate Mapping ---
  function getMouseCoords(e) {
    const rect = canvas.getBoundingClientRect();
    let cx, cy;
    if (e.touches && e.touches.length > 0) {
      cx = e.touches[0].clientX;
      cy = e.touches[0].clientY;
    } else {
      cx = e.clientX;
      cy = e.clientY;
    }
    return {
      x: Math.round(cx - rect.left),
      y: Math.round(cy - rect.top)
    };
  }

  // --- Canvas Drawing Handlers ---
  function startDrawingSystem() {
    // Correct canvas bounds to avoid blur
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    
    // Clear references
    isDrawing = false;
    currentStrokePoints = [];
    lastActualPos = null;
    lastVirtualPos = null;
    cumulativeDistance = 0;
    currentSensitivity = 1.0;
    lastDelta = { dx: 0, dy: 0 };
    inversionEndTime = 0;

    redrawCanvas();
    updateHUDStats();
  }

  // Mouse / Touch Event Hooks
  canvas.addEventListener('mousedown', canvasMouseDown);
  canvas.addEventListener('touchstart', canvasMouseDown, { passive: true });
  window.addEventListener('mousemove', canvasMouseMove);
  window.addEventListener('touchmove', canvasMouseMove, { passive: false });
  window.addEventListener('mouseup', canvasMouseUp);
  window.addEventListener('touchend', canvasMouseUp);

  function canvasMouseDown(e) {
    if (state.isLocked) return;
    if (state.appState !== 'TASK' && state.appState !== 'TRAINING') return;

    // Convert Event target positions
    const coords = getMouseCoords(e);
    
    isDrawing = true;
    lastActualPos = { x: coords.x, y: coords.y };
    lastVirtualPos = { x: coords.x, y: coords.y };
    
    strokeStartTimeMs = performance.now();
    if (currentStrokePoints.length === 0) {
      firstStrokeStartTimeMs = strokeStartTimeMs;
    }

    cumulativeDistance = 0;
    currentSensitivity = 1.0;
    lastDelta = { dx: 0, dy: 0 };
    inversionEndTime = 0;

    const absoluteTimestamp = Date.now();
    currentStrokePoints = [{ x: coords.x, y: coords.y, t: absoluteTimestamp, isInverted: false }];
    redrawCanvas();
  }

  function canvasMouseMove(e) {
    if (state.appState !== 'TASK' && state.appState !== 'TRAINING') return;

    const coords = getMouseCoords(e);
    const absNow = Date.now();

    if (!isDrawing) {
      lastVirtualPos = { x: coords.x, y: coords.y };
      redrawCanvas();
      return;
    }

    if (state.isLocked) return;
    e.preventDefault(); // suppress window panning on touchscreen drag

    let dx = coords.x - lastActualPos.x;
    let dy = coords.y - lastActualPos.y;

    // A - Inertia Dynamic Control Logic
    if (state.selectedGroup === 'INERTIA') {
      const stepDist = Math.sqrt(dx * dx + dy * dy);
      if (stepDist === 0) {
        currentSensitivity = 1.0;
        cumulativeDistance = 0;
        lastDelta = { dx: 0, dy: 0 };
      } else {
        cumulativeDistance += stepDist;
        currentSensitivity = 1.0 + (Math.floor(cumulativeDistance / state.inertiaStep) * state.inertiaInc);
      }

      const rawTargetDx = dx * currentSensitivity;
      const rawTargetDy = dy * currentSensitivity;

      // Blur high-velocity ladder steps via low pass smoothing
      dx = rawTargetDx * (1 - state.inertiaSmoothing) + lastDelta.dx * state.inertiaSmoothing;
      dy = rawTargetDy * (1 - state.inertiaSmoothing) + lastDelta.dy * state.inertiaSmoothing;
      lastDelta = { dx, dy };
    }

    // B - Mirror Boundaries Detection Control
    let isCurrentlyInverted = absNow < inversionEndTime;
    if (state.selectedGroup === 'MIRROR') {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const vx = lastVirtualPos.x;
      const vy = lastVirtualPos.y;

      const halfSize = state.mirrorSize / 2;
      const innerHalf = halfSize - state.mirrorThickness;

      const dxFromCenter = Math.abs(vx - cx);
      const dyFromCenter = Math.abs(vy - cy);

      // Identify coordinates overlap within active boundary frame
      const pointsOnBoundaries = (dxFromCenter <= halfSize && dyFromCenter <= halfSize) &&
                                 !(dxFromCenter <= innerHalf && dyFromCenter <= innerHalf);

      if (pointsOnBoundaries && absNow >= inversionEndTime) {
        // Toggle control polarity
        inversionEndTime = absNow + state.mirrorDuration;
        isCurrentlyInverted = true;
      }

      if (isCurrentlyInverted) {
        dx *= -1;
        dy *= -1;
      }
    }

    const nextVirtualX = lastVirtualPos.x + dx;
    const nextVirtualY = lastVirtualPos.y + dy;

    // Safety edge clipping limits
    const safeX = Math.max(0, Math.min(window.innerWidth, nextVirtualX));
    const safeY = Math.max(0, Math.min(window.innerHeight, nextVirtualY));

    currentStrokePoints.push({
      x: Math.round(safeX),
      y: Math.round(safeY),
      t: absNow,
      isInverted: isCurrentlyInverted
    });

    lastVirtualPos = { x: safeX, y: safeY };
    lastActualPos = { x: coords.x, y: coords.y };
    redrawCanvas();
  }

  function canvasMouseUp() {
    if (!isDrawing) return;
    isDrawing = false;
    lastStrokeEndTimeMs = performance.now();

    if (currentStrokePoints.length > 0) {
      if (state.appState === 'TASK') {
        state.isLocked = true;
        showTaskLockButtons();
      } else if (state.appState === 'TRAINING') {
        // Simple training stepper forwarding
        if (state.trainingStep < 3) {
          state.trainingStep += 1;
          const label = document.getElementById('training-step-number');
          if (label) label.innerText = state.trainingStep;
          currentStrokePoints = [];
          redrawCanvas();
        } else {
          state.appState = 'INSTRUCTION';
          currentStrokePoints = [];
          renderActiveScreen();
        }
      }
    }
  }

  // Resize listener
  window.addEventListener('resize', () => {
    if (state.appState === 'TASK' || state.appState === 'TRAINING') {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      redrawCanvas();
    }
  });

  // --- Circle Points Mapping for Visual Overlays ---
  function getExperimentDotsArray(isTraining, stepIdx) {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const startX = cx - NINE_DOTS_SIZE / 2;
    const startY = cy - NINE_DOTS_SIZE / 2;

    const dots = [];
    if (!isTraining) {
      // Full 3x3 layout logic map
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          dots.push({
            cx: startX + NINE_DOTS_PADDING + c * NINE_DOTS_SPACING,
            cy: startY + NINE_DOTS_PADDING + r * NINE_DOTS_SPACING,
            r: DOT_RADIUS
          });
        }
      }
    } else {
      // 3 individual training pair levels
      if (stepIdx === 1) {
        dots.push({ cx: startX + NINE_DOTS_PADDING, cy: startY + NINE_DOTS_PADDING, r: DOT_RADIUS });
        dots.push({ cx: startX + NINE_DOTS_PADDING + 2 * NINE_DOTS_SPACING, cy: startY + NINE_DOTS_PADDING + 2 * NINE_DOTS_SPACING, r: DOT_RADIUS });
      } else if (stepIdx === 2) {
        dots.push({ cx: startX + NINE_DOTS_PADDING, cy: startY + NINE_DOTS_PADDING + NINE_DOTS_SPACING, r: DOT_RADIUS });
        dots.push({ cx: startX + NINE_DOTS_PADDING + 2 * NINE_DOTS_SPACING, cy: startY + NINE_DOTS_PADDING + NINE_DOTS_SPACING, r: DOT_RADIUS });
      } else if (stepIdx === 3) {
        dots.push({ cx: startX + NINE_DOTS_PADDING + NINE_DOTS_SPACING, cy: startY + NINE_DOTS_PADDING, r: DOT_RADIUS });
        dots.push({ cx: startX + NINE_DOTS_PADDING + NINE_DOTS_SPACING, cy: startY + NINE_DOTS_PADDING + 2 * NINE_DOTS_SPACING, r: DOT_RADIUS });
      }
    }
    return dots;
  }

  // --- Dynamic Canvas Drawing Loop ---
  function redrawCanvas() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 1 - Draw Calibration/Alignment Grids if toggled
    if (state.showGrid) {
      drawCoordinateGridLines();
    }

    // 2 - Render Mirror Frame indicator boundary
    if (state.selectedGroup === 'MIRROR') {
      drawActiveMirrorFrame();
    }

    // 3 - Draw Task dots
    const isTraining = state.appState === 'TRAINING';
    const activeDots = getExperimentDotsArray(isTraining, state.trainingStep);
    
    ctx.fillStyle = '#000000';
    activeDots.forEach(node => {
      ctx.beginPath();
      ctx.arc(node.cx, node.cy, node.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // 4 - Render Drawn Lines
    if (currentStrokePoints.length >= 2) {
      ctx.beginPath();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = BRUSH_COLOR;
      ctx.lineWidth = BRUSH_WIDTH;
      ctx.moveTo(currentStrokePoints[0].x, currentStrokePoints[0].y);
      for (let i = 1; i < currentStrokePoints.length; i++) {
        ctx.lineTo(currentStrokePoints[i].x, currentStrokePoints[i].y);
      }
      ctx.stroke();
    }

    // 5 - Draw Virtual Brush Cursor
    if (lastVirtualPos && (isDrawing || state.selectedGroup !== 'CONTROL')) {
      const absTime = Date.now();
      const needsInvertedColor = absTime < inversionEndTime;
      
      ctx.beginPath();
      ctx.arc(lastVirtualPos.x, lastVirtualPos.y, BRUSH_WIDTH + 1, 0, Math.PI * 2);
      ctx.fillStyle = needsInvertedColor ? '#0000ff' : BRUSH_COLOR;
      ctx.fill();
    }
  }

  function drawCoordinateGridLines() {
    const spaceHalf = NINE_DOTS_SPACING / 2;
    ctx.save();
    
    // Draw minor subgrid lines
    ctx.strokeStyle = 'rgba(156, 163, 175, 0.15)';
    ctx.lineWidth = 0.5;
    for (let x = 0; x < canvas.width; x += spaceHalf) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += spaceHalf) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // Draw major grid lines
    ctx.strokeStyle = 'rgba(75, 85, 99, 0.35)';
    ctx.lineWidth = 1.0;
    for (let x = 0; x < canvas.width; x += NINE_DOTS_SPACING) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += NINE_DOTS_SPACING) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // Center Crosshair guideline ticks
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2, 0); ctx.lineTo(canvas.width / 2, canvas.height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2); ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();

    ctx.restore();
  }

  function drawActiveMirrorFrame() {
    if (!state.mirrorVisible) return;
    
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const size = state.mirrorSize;
    const thickness = state.mirrorThickness;
    
    ctx.save();
    ctx.strokeStyle = 'rgba(124, 58, 237, 0.15)';
    ctx.lineWidth = thickness;
    // Draw outline square box
    ctx.strokeRect(cx - (size / 2) + (thickness / 2), cy - (size / 2) + (thickness / 2), size - thickness, size - thickness);
    ctx.restore();
  }

  // --- Toggle UI HUD buttons ---
  function showTaskLockButtons() {
    const hudGroup = document.getElementById('task-lock-hud');
    if (hudGroup) hudGroup.classList.remove('hidden');
  }

  function hideTaskLockButtons() {
    const hudGroup = document.getElementById('task-lock-hud');
    if (hudGroup) hudGroup.classList.add('hidden');
  }

  // Lock Actions: 'Продолжить' or 'Сохранить'
  const taskContinueBtn = document.getElementById('task-action-continue');
  if (taskContinueBtn) {
    taskContinueBtn.addEventListener('click', () => {
      registerTrialRecord();
      state.currentTrialNumber += 1;
      state.isLocked = false;
      
      trialStartTimeMs = performance.now();
      currentStrokePoints = [];
      cumulativeDistance = 0;
      currentSensitivity = 1.0;
      inversionEndTime = 0;
      
      hideTaskLockButtons();
      redrawCanvas();
      updateHUDStats();
    });
  }

  const taskSaveBtn = document.getElementById('task-action-save');
  if (taskSaveBtn) {
    taskSaveBtn.addEventListener('click', () => {
      registerTrialRecord();
      state.finishReason = 'EARLY';
      state.elapsedTime = Math.round((performance.now() - state.taskStartTime) / 1000);
      clearInterval(state.timerInterval);
      state.appState = 'SURVEY';
      state.surveyStep = 0;
      
      hideTaskLockButtons();
      renderActiveScreen();
    });
  }

  // --- Compile trial record values ---
  function registerTrialRecord() {
    const activePointsArray = [...currentStrokePoints];
    const durationMs = performance.now() - trialStartTimeMs;
    const reactionTimeMs = firstStrokeStartTimeMs > 0 ? (firstStrokeStartTimeMs - trialStartTimeMs) : -1;
    
    state.allTrials.push({
      trialNumber: state.currentTrialNumber,
      group: state.selectedGroup,
      points: activePointsArray,
      trialDuration: Math.round(durationMs),
      reactionTime: Math.round(reactionTimeMs),
      
      // Control parameters
      inertiaStep: state.selectedGroup === 'INERTIA' ? state.inertiaStep : undefined,
      inertiaInc: state.selectedGroup === 'INERTIA' ? state.inertiaInc : undefined,
      inertiaSmoothing: state.selectedGroup === 'INERTIA' ? state.inertiaSmoothing : undefined,
      mirrorSize: state.selectedGroup === 'MIRROR' ? state.mirrorSize : undefined,
      mirrorThickness: state.selectedGroup === 'MIRROR' ? state.mirrorThickness : undefined,
      mirrorDuration: state.selectedGroup === 'MIRROR' ? state.mirrorDuration : undefined
    });
    
    // Clear timing indicators
    firstStrokeStartTimeMs = 0;
  }

  // --- Dynamic Stats display ---
  function updateHUDStats() {
    const groupBadge = document.getElementById('hud-group-badge');
    const trialBade = document.getElementById('hud-trial-badge');
    const timerLabel = document.getElementById('hud-timer-badge');
    const timerRow = document.getElementById('stats-hud-timer-raw');

    if (groupBadge) groupBadge.innerText = state.selectedGroup === 'MIRROR' ? 'Mirror' : state.selectedGroup === 'INERTIA' ? 'Inertia' : 'Control';
    if (trialBade) trialBade.innerText = state.currentTrialNumber;
    
    const minutes = Math.floor(state.elapsedTime / 60);
    const seconds = state.elapsedTime % 60;
    const timerStr = `${minutes}:${seconds.toString().padStart(2, '0')}`;
    
    if (timerLabel) timerLabel.innerText = timerStr;
    if (timerRow) timerRow.innerText = timerStr;
  }

  // --- Setting parameters HUD updates ---
  function renderSettingsHUDs() {
    const hudContainer = document.getElementById('top-hud-stats');
    const settingsPanel = document.getElementById('settings-control-panel');
    const settingsInside = document.getElementById('settings-panel-inputs');

    // Stats HUD visibility
    if (hudContainer) {
      if (state.appState === 'TASK' || state.appState === 'TRAINING') {
        hudContainer.classList.remove('hidden');
        const timerBlock = document.getElementById('hud-timer-container');
        if (timerBlock) {
          if (state.appState === 'TASK') timerBlock.classList.remove('hidden');
          else timerBlock.classList.add('hidden');
        }
      } else {
        hudContainer.classList.add('hidden');
      }
    }

    // Toggle HUD setup elements
    if (!state.showSettings || (state.appState !== 'TASK' && state.appState !== 'TRAINING')) {
      if (settingsPanel) settingsPanel.classList.add('hidden');
      return;
    }

    if (settingsPanel) settingsPanel.classList.remove('hidden');

    // Customize controls inputs in panel of groups
    let innerHTML = "";
    if (state.selectedGroup === 'INERTIA') {
      innerHTML = `
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Шаг инерции</span>
            <span class="font-bold text-red-600 bg-red-50 px-2 rounded" id="label-inertia-step">${state.inertiaStep} px</span>
          </div>
          <input type="range" min="5" max="1000" step="5" value="${state.inertiaStep}" id="slider-inertia-step" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-red-600 cursor-pointer accent-red" />
          <p class="text-[11px] text-gray-500 mt-1">Через сколько пикселей пути чувствительность вырастет</p>
        </div>
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Прирост</span>
            <span class="font-bold text-red-600 bg-red-50 px-2 rounded" id="label-inertia-inc">${(state.inertiaInc * 100).toFixed(0)}%</span>
          </div>
          <input type="range" min="0.01" max="2.00" step="0.01" value="${state.inertiaInc}" id="slider-inertia-inc" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-red-600 cursor-pointer accent-red" />
          <p class="text-[11px] text-gray-500 mt-1">На сколько процентов растет чувствительность за каждый шаг</p>
        </div>
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Сглаживание</span>
            <span class="font-bold text-red-600 bg-red-50 px-2 rounded" id="label-inertia-smoothing">${(state.inertiaSmoothing * 100).toFixed(0)}%</span>
          </div>
          <input type="range" min="0" max="0.95" step="0.01" value="${state.inertiaSmoothing}" id="slider-inertia-smoothing" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-red-600 cursor-pointer accent-red" />
          <p class="text-[11px] text-gray-500 mt-1">Уменьшает эффект "лесенки" при высокой скорости движения</p>
        </div>
      `;
    } else if (state.selectedGroup === 'MIRROR') {
      innerHTML = `
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Размер рамки</span>
            <span class="font-bold text-purple-600 bg-purple-50 px-2 rounded" id="label-mirror-size">${state.mirrorSize} px</span>
          </div>
          <input type="range" min="50" max="1500" step="10" value="${state.mirrorSize}" id="slider-mirror-size" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-purple-600 cursor-pointer accent-purple" />
        </div>
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Толщина границ</span>
            <span class="font-bold text-purple-600 bg-purple-50 px-2 rounded" id="label-mirror-thick">${state.mirrorThickness} px</span>
          </div>
          <input type="range" min="2" max="250" step="1" value="${state.mirrorThickness}" id="slider-mirror-thick" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-purple-600 cursor-pointer accent-purple" />
          <p class="text-[11px] text-gray-500 mt-1">Активная зона инверсии работает только на границах рамки</p>
        </div>
        <div class="mb-6">
          <div class="flex justify-between text-base mb-2">
            <span class="text-gray-800 font-semibold">Длительность инверсии</span>
            <span class="font-bold text-purple-600 bg-purple-50 px-2 rounded" id="label-mirror-dur">${state.mirrorDuration} ms</span>
          </div>
          <input type="range" min="100" max="3000" step="50" value="${state.mirrorDuration}" id="slider-mirror-dur" class="w-full h-3 bg-gray-200 rounded-lg appearance-none accent-purple-600 cursor-pointer accent-purple" />
        </div>
        <div class="mt-4 flex items-center gap-3 p-3 bg-purple-50 rounded-xl border border-purple-100">
          <input type="checkbox" id="checkbox-mirror-visible" ${state.mirrorVisible ? 'checked' : ''} class="w-5 h-5 accent-purple-600 cursor-pointer" />
          <label for="checkbox-mirror-visible" class="text-sm font-semibold text-gray-800 cursor-pointer">Видимость рамки</label>
        </div>
      `;
    } else {
      innerHTML = `
        <div class="text-gray-500 italic text-center py-6">
          Для контрольной группы дополнительные настройки отсутствуют
        </div>
      `;
    }

    // Append Grid visibility common setup
    innerHTML += `
      <div class="mt-6 pt-4 border-t border-gray-100">
        <label class="flex items-center gap-3 cursor-pointer group">
          <input type="checkbox" id="checkbox-grid-visible" ${state.showGrid ? 'checked' : ''} class="w-5 h-5 accent-blue-600 cursor-pointer" />
          <span class="text-sm font-bold text-gray-700 group-hover:text-blue-600 transition-colors uppercase tracking-wider">Режим сетки (Grid)</span>
        </label>
        <p class="text-[10px] text-gray-400 mt-1 uppercase tracking-tight">Включает координатную сетку для проверки выравнивания точек</p>
      </div>
    `;

    settingsInside.innerHTML = innerHTML;

    // Attach Event binding sliders
    attachSettingsEvents();
  }

  function attachSettingsEvents() {
    // Grid checkbox switch
    const gridCheck = document.getElementById('checkbox-grid-visible');
    if (gridCheck) {
      gridCheck.addEventListener('change', (e) => {
        state.showGrid = e.target.checked;
        redrawCanvas();
      });
    }

    // Inertia bindings
    if (state.selectedGroup === 'INERTIA') {
      const stepSlider = document.getElementById('slider-inertia-step');
      if (stepSlider) {
        stepSlider.addEventListener('input', (e) => {
          state.inertiaStep = parseInt(e.target.value);
          document.getElementById('label-inertia-step').innerText = `${state.inertiaStep} px`;
        });
      }
      const incSlider = document.getElementById('slider-inertia-inc');
      if (incSlider) {
        incSlider.addEventListener('input', (e) => {
          state.inertiaInc = parseFloat(e.target.value);
          document.getElementById('label-inertia-inc').innerText = `${(state.inertiaInc * 100).toFixed(0)}%`;
        });
      }
      const smoothSlider = document.getElementById('slider-inertia-smoothing');
      if (smoothSlider) {
        smoothSlider.addEventListener('input', (e) => {
          state.inertiaSmoothing = parseFloat(e.target.value);
          document.getElementById('label-inertia-smoothing').innerText = `${(state.inertiaSmoothing * 100).toFixed(0)}%`;
        });
      }
    }

    // Mirror bindings
    if (state.selectedGroup === 'MIRROR') {
      const sizeSlider = document.getElementById('slider-mirror-size');
      if (sizeSlider) {
        sizeSlider.addEventListener('input', (e) => {
          state.mirrorSize = parseInt(e.target.value);
          document.getElementById('label-mirror-size').innerText = `${state.mirrorSize} px`;
          redrawCanvas();
        });
      }
      const thickSlider = document.getElementById('slider-mirror-thick');
      if (thickSlider) {
        thickSlider.addEventListener('input', (e) => {
          state.mirrorThickness = parseInt(e.target.value);
          document.getElementById('label-mirror-thick').innerText = `${state.mirrorThickness} px`;
          redrawCanvas();
        });
      }
      const durSlider = document.getElementById('slider-mirror-dur');
      if (durSlider) {
        durSlider.addEventListener('input', (e) => {
          state.mirrorDuration = parseInt(e.target.value);
          document.getElementById('label-mirror-dur').innerText = `${state.mirrorDuration} ms`;
        });
      }
      const visCheck = document.getElementById('checkbox-mirror-visible');
      if (visCheck) {
        visCheck.addEventListener('change', (e) => {
          state.mirrorVisible = e.target.checked;
          redrawCanvas();
        });
      }
    }
  }

  // --- Multi-Step Survey Rendering ---
  function renderSurveyUI() {
    const box = document.getElementById('screen-survey');
    box.classList.remove('hidden');

    let html = "";
    
    // --- Step 0: Warm Instruction Intro ---
    if (state.surveyStep === 0) {
      html = `
        <div class="max-w-3xl mx-auto text-center py-10 px-6 fade-in">
          <p class="text-2xl text-gray-800 leading-relaxed font-semibold mb-8">
            Пожалуйста, ответьте на вопросы о том, как проходил Ваш поиск решения. Если задача не была решена, отвечайте о чувствах, которые вы испытали, когда увидели правильный ответ.
          </p>
          <div class="mt-8">
            <span class="inline-block animate-pulse bg-blue-100 text-blue-800 font-bold px-6 py-3 rounded-full text-lg">
              Если готовы, нажмите ПРОБЕЛ
            </span>
          </div>
        </div>
      `;
    }

    // --- Step 1: Already Solved ---
    else if (state.surveyStep === 1) {
      html = `
        <div class="max-w-2xl mx-auto text-center py-10 fade-in">
          <h2 class="text-3xl font-extrabold text-gray-900 mb-12">Решали ли Вы данную задачу ранее?</h2>
          <div class="flex gap-6 justify-center">
            <button id="survey-solved-yes" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-5 px-16 rounded-2xl text-2xl shadow-md transition-all">Да</button>
            <button id="survey-solved-no" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-5 px-16 rounded-2xl text-2xl shadow-md transition-all">Нет</button>
          </div>
        </div>
      `;
    }

    // --- Step 2: Insight Check ---
    else if (state.surveyStep === 2) {
      html = `
        <div class="max-w-4xl mx-auto text-center py-10 px-6 fade-in">
          <h2 class="text-2xl font-bold text-gray-900 leading-relaxed mb-10">
            Испытали ли Вы инсайт во время решения данной задачи? Инсайт - это своего рода Ага-реакция, характеризующаяся внезапностью и очевидностью. Как озарение. Вы относительно уверены в правильности своего решения без проверки. И наоборот, Вы не испытываете Ага-реакции, если решение произошло для вас медленно и пошагово, если вам необходимо проверить решение ещё раз. В качестве примера представьте лампочку, которая включается сразу в отличие от медленно разгорающейся. Мы просим Вас дать личную оценку о наличии или отсутствии Ага, здесь нет правильных или неправильных ответов. Просто следуйте своей интуиции. Испытали ли Вы инсайт во время решения?
          </h2>
          <div class="flex gap-6 justify-center">
            <button id="survey-insight-yes" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-5 px-16 rounded-2xl text-2xl shadow-md transition-all">Да</button>
            <button id="survey-insight-no" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-5 px-16 rounded-2xl text-2xl shadow-md transition-all">Нет</button>
          </div>
        </div>
      `;
    }

    // --- Slider Steps (3 till 8) ---
    else if (state.surveyStep >= 3 && state.surveyStep <= 8) {
      let title = "";
      let labelLeft = "";
      let labelRight = "";
      let targetField = "";

      switch (state.surveyStep) {
        case 3:
          title = "В момент, когда я нашел решение, я испытал";
          labelLeft = "неприятные чувства";
          labelRight = "приятные чувства";
          targetField = "Удовольствие";
          break;
        case 4:
          title = "Момент, когда я нашел решение, был для меня";
          labelLeft = "ожидаемым";
          labelRight = "удивительным";
          targetField = "Удивление";
          break;
        case 5:
          title = "Это решение пришло ко мне";
          labelLeft = "шаг за шагом";
          labelRight = "целиком";
          targetField = "Внезапность";
          break;
        case 6:
          title = "Когда я решил задачу, то почувствовал";
          labelLeft = "напряжение";
          labelRight = "облегчение";
          targetField = "Облегчение";
          break;
        case 7:
          title = "В момент обнаружения решения я был уверен в правильности полученного решения";
          labelLeft = "не уверен";
          labelRight = "уверен";
          targetField = "Уверенность";
          break;
        case 8:
          title = "Я с нетерпением жду следующего задания";
          labelLeft = "не согласен";
          labelRight = "согласен";
          targetField = "Драйв";
          break;
      }

      html = `
        <div class="max-w-3xl mx-auto text-center py-10 px-6 fade-in">
          <h2 class="text-3xl font-extrabold text-gray-900 leading-tight mb-16">${title}</h2>
          <div class="w-full mb-12">
            <input 
              type="range" min="0" max="100" step="1" value="${state.surveyAnswers[targetField]}" id="survey-slider-input"
              class="w-full h-4 bg-gray-200 rounded-lg appearance-none cursor-pointer"
            />
            <div class="flex justify-between mt-6 text-xl font-bold text-gray-700">
              <span class="max-w-[180px] text-left">${labelLeft}</span>
              <span class="max-w-[180px] text-right">${labelRight}</span>
            </div>
          </div>
          <button id="survey-slider-save" class="mt-8 bg-blue-600 hover:bg-blue-700 text-white font-extrabold py-5 px-16 rounded-2xl shadow-xl transition-all transform hover:scale-105 text-xl">
            сохранить ответ
          </button>
        </div>
      `;
    }

    // --- Step 9: Gender choice ---
    else if (state.surveyStep === 9) {
      html = `
        <div class="max-w-2xl mx-auto text-center py-10 fade-in">
          <h2 class="text-3xl font-extrabold text-gray-800 mb-12">Укажите ваш пол</h2>
          <div class="flex gap-6 justify-center">
            <button id="gender-male" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-4 px-14 rounded-2xl text-xl shadow-md transition-all">Мужской</button>
            <button id="gender-female" class="bg-gray-50 border-2 border-gray-200 hover:border-blue-500 hover:bg-blue-50 text-gray-800 font-extrabold py-4 px-14 rounded-2xl text-xl shadow-md transition-all">Женский</button>
          </div>
        </div>
      `;
    }

    // --- Step 10: Age numeric field ---
    else if (state.surveyStep === 10) {
      html = `
        <div class="max-w-2xl mx-auto text-center py-10 fade-in">
          <h2 class="text-3xl font-extrabold text-gray-800 mb-10">Укажите ваш возраст</h2>
          <div class="mb-10">
            <input 
              type="number" id="survey-age-input" placeholder="--" min="5" max="110" required 
              value="${state.surveyAnswers.age}"
              class="text-5xl text-center border-b-4 border-blue-500 outline-none w-48 font-extrabold bg-transparent text-gray-900"
            />
          </div>
          <button id="survey-btn-complete" class="bg-blue-600 hover:bg-blue-700 text-white font-extrabold py-4 px-16 rounded-2xl shadow-xl transition-all transform hover:scale-105 text-xl">
            закончить
          </button>
          <div id="survey-age-error" class="text-red-500 font-semibold mt-4 h-6"></div>
        </div>
      `;
    }

    box.innerHTML = html;

    // Attach local button listener callbacks
    attachSurveyEvents();
  }

  function attachSurveyEvents() {
    if (state.surveyStep === 1) {
      const bYes = document.getElementById('survey-solved-yes');
      const bNo = document.getElementById('survey-solved-no');
      if (bYes) bYes.addEventListener('click', () => { state.surveyAnswers.solvedBefore = 'Да'; state.surveyStep = 2; renderSurveyUI(); });
      if (bNo) bNo.addEventListener('click', () => { state.surveyAnswers.solvedBefore = 'Нет'; state.surveyStep = 2; renderSurveyUI(); });
    }

    else if (state.surveyStep === 2) {
      const bYes = document.getElementById('survey-insight-yes');
      const bNo = document.getElementById('survey-insight-no');
      if (bYes) bYes.addEventListener('click', () => { state.surveyAnswers.insight = 'Да'; state.surveyStep = 3; renderSurveyUI(); });
      if (bNo) bNo.addEventListener('click', () => { state.surveyAnswers.insight = 'Нет'; state.surveyStep = 3; renderSurveyUI(); });
    }

    else if (state.surveyStep >= 3 && state.surveyStep <= 8) {
      const svSlider = document.getElementById('survey-slider-input');
      const bSave = document.getElementById('survey-slider-save');
      
      let fields = ["Удовольствие", "Удивление", "Внезапность", "Облегчение", "Уверенность", "Драйв"];
      let currentField = fields[state.surveyStep - 3];
      
      let hasInteracted = false;
      svSlider.addEventListener('input', (e) => {
        state.surveyAnswers[currentField] = parseInt(e.target.value);
        hasInteracted = true;
      });

      if (bSave) {
        bSave.addEventListener('click', () => {
          state.surveyStep += 1;
          renderSurveyUI();
        });
      }
    }

    else if (state.surveyStep === 9) {
      const bMale = document.getElementById('gender-male');
      const bFemale = document.getElementById('gender-female');
      if (bMale) bMale.addEventListener('click', () => { state.surveyAnswers.gender = 'Мужской'; state.surveyStep = 10; renderSurveyUI(); });
      if (bFemale) bFemale.addEventListener('click', () => { state.surveyAnswers.gender = 'Женский'; state.surveyStep = 10; renderSurveyUI(); });
    }

    else if (state.surveyStep === 10) {
      const ageInput = document.getElementById('survey-age-input');
      if (ageInput) ageInput.focus();

      const bComplete = document.getElementById('survey-btn-complete');
      if (bComplete) {
        bComplete.addEventListener('click', () => {
          const val = ageInput.value.trim();
          if (!val || isNaN(val) || parseInt(val) < 6 || parseInt(val) > 115) {
            const err = document.getElementById('survey-age-error');
            err.innerText = "Пожалуйста, введите корректный возраст.";
            return;
          }
          state.surveyAnswers.age = val;

          // Attempt Auto saving/Data propagation on finish
          uploadResultsToDataPipe();

          // Move to finalized state
          state.appState = 'FINISHED';
          renderActiveScreen();
        });
      }
    }
  }

  // --- CSV Output Generator ---
  function generateCSVData() {
    const delimiter = ';';
    const headers = [
      "isElement", "trialNumber", "lineLength", "x", "y", "time1", "time2", "group", 
      "isInverted", "inertiaStep", "inertiaInc", "inertiaSmoothing", "mirrorSize", "mirrorThickness", "mirrorDuration",
      "solvedBefore", "insight", "Удовольствие", "Удивление", "Внезапность", "Облегчение", "Уверенность", "Драйв", "gender", "age",
      "trialDuration", "totalTaskTime", "pId", "attentionAttempts", "rtDrawStart"
    ];
    
    const rows = [headers.join(delimiter)];

    // Matlab fixed circle layouts coordinate layout offsets
    const metaRows = [
      ["0", "900", "seconds", "10,1", "-1", "1920", "1081", "96"],
      ["1", "631", "278", "40", "45", "0", "0"],
      ["1", "747", "278", "40", "45", "0", "0"],
      ["1", "863", "278", "40", "45", "0", "0"],
      ["1", "631", "394", "40", "45", "0", "0"],
      ["1", "747", "394", "40", "45", "0", "0"],
      ["1", "863", "394", "40", "45", "0", "0"],
      ["1", "631", "510", "40", "45", "0", "0"],
      ["1", "747", "510", "40", "45", "0", "0"],
      ["1", "863", "510", "40", "45", "0", "0"],
      ["1", "515", "510", "0", "0", "0", "0"]
    ];

    metaRows.forEach(meta => {
      const paddedLine = [...meta];
      while (paddedLine.length < headers.length) paddedLine.push("");
      rows.push(paddedLine.join(delimiter));
    });

    // Populate each recorded trial
    state.allTrials.forEach(trial => {
      const strokePoints = trial.points;
      const trialStartTimeAbs = strokePoints.length > 0 ? strokePoints[0].t : 0;
      
      if (strokePoints.length === 0) {
        // Flat records of no drawing
        const entry = [
          "0",
          trial.trialNumber,
          "-1",
          "", // x
          "", // y
          "", // time1
          "", // time2
          trial.group,
          "", // isInverted
          trial.inertiaStep ?? "",
          trial.inertiaInc ?? "",
          trial.inertiaSmoothing ?? "",
          trial.mirrorSize ?? "",
          trial.mirrorThickness ?? "",
          trial.mirrorDuration ?? "",
          state.surveyAnswers.solvedBefore ?? "",
          state.surveyAnswers.insight ?? "",
          state.surveyAnswers.Удовольствие ?? "",
          state.surveyAnswers.Удивление ?? "",
          state.surveyAnswers.Внезапность ?? "",
          state.surveyAnswers.Облегчение ?? "",
          state.surveyAnswers.Уверенность ?? "",
          state.surveyAnswers.Драйв ?? "",
          state.surveyAnswers.gender ?? "",
          state.surveyAnswers.age ?? "",
          (trial.trialDuration / 1000).toFixed(3).replace('.', ','),
          state.elapsedTime.toString().replace('.', ','),
          participantID,
          state.attentionAttempts,
          "-1"
        ];
        rows.push(entry.join(delimiter));
      } else {
        // Detailed log of touch coordinates
        strokePoints.forEach((pt, index) => {
          const timeOffset = pt.t - trialStartTimeAbs;
          const quantizedTime = Math.floor(timeOffset / 16) * 16;
          
          const entry = [
            "0",
            trial.trialNumber,
            index, // acts as index/line length counter
            pt.x,
            pt.y,
            timeOffset,
            quantizedTime,
            trial.group,
            pt.isInverted ? "1" : "0",
            trial.inertiaStep ?? "",
            trial.inertiaInc ?? "",
            trial.inertiaSmoothing ?? "",
            trial.mirrorSize ?? "",
            trial.mirrorThickness ?? "",
            trial.mirrorDuration ?? "",
            state.surveyAnswers.solvedBefore ?? "",
            state.surveyAnswers.insight ?? "",
            state.surveyAnswers.Удовольствие ?? "",
            state.surveyAnswers.Удивление ?? "",
            state.surveyAnswers.Внезапность ?? "",
            state.surveyAnswers.Облегчение ?? "",
            state.surveyAnswers.Уверенность ?? "",
            state.surveyAnswers.Драйв ?? "",
            state.surveyAnswers.gender ?? "",
            state.surveyAnswers.age ?? "",
            (trial.trialDuration / 1000).toFixed(3).replace('.', ','),
            state.elapsedTime.toString().replace('.', ','),
            participantID,
            state.attentionAttempts,
            trial.reactionTime
          ];
          rows.push(entry.join(delimiter));
        });
      }
    });

    return rows.join('\n');
  }

  // --- JSON Data Packing ---
  function generateJSONString() {
    return JSON.stringify({
      metadata: rawMetadata,
      attentionAttempts: state.attentionAttempts,
      totalTaskDurationSeconds: state.elapsedTime,
      group: state.selectedGroup,
      survey: state.surveyAnswers,
      trials: state.allTrials
    }, null, 2);
  }

  // --- DataPipe fetch POST call ---
  function uploadResultsToDataPipe() {
    try {
      const csvStr = generateCSVData();
      const jsonStr = generateJSONString();

      // Encode payload contents in safe Base64 representation
      const base64CSV = btoa(unescape(encodeURIComponent(csvStr)));
      const base64JSON = btoa(unescape(encodeURIComponent(jsonStr)));

      const datasetID = "9xipvIFnmYRk"; // Supplied experiment key

      // Push CSV DataPipe file
      fetch("https://pipe.jspsych.org/api/base64/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "*/*"
        },
        body: JSON.stringify({
          experimentID: datasetID,
          filename: `nine_dots_${participantID}_${Date.now()}.csv`,
          data: base64CSV
        })
      })
      .then(r => {
        if (r.ok) console.log("CSV results successfully propagated to DataPipe.");
        else throw new Error(`Server returned status ${r.status}`);
      })
      .catch(e => {
        console.error("DataPipe CSV delivery exception: ", e);
        showNotice("Ошибка автосохранения на сервер (DataPipe CSV). Рекомендуется скачать результаты вручную на следующем шаге.", "error");
      });

      // Push JSON DataPipe file to preserve raw structure
      fetch("https://pipe.jspsych.org/api/base64/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "*/*"
        },
        body: JSON.stringify({
          experimentID: datasetID,
          filename: `nine_dots_${participantID}_${Date.now()}.json`,
          data: base64JSON
        })
      })
      .then(r => {
        if (r.ok) console.log("JSON schema successfully logged to DataPipe.");
      })
      .catch(e => console.warn("Optional JSON DataPipe failed, primary CSV is active.", e));

    } catch (err) {
      console.error("Exception compiling pipeline upload: ", err);
      showNotice("Не удалось отправить результаты на сервер. Пожалуйста, скачайте отчет на странице экспорта.", "error");
    }
  }

  // --- Export Screen Display Render ---
  function renderExportUI() {
    const space = document.getElementById('screen-export');
    space.classList.remove('hidden');

    const csvDataString = generateCSVData();
    const previewEl = document.getElementById('export-csv-preview');
    if (previewEl) {
      previewEl.innerText = csvDataString || "Результаты пусты.";
    }

    // Attach click events
    const dCsv = document.getElementById('btn-download-csv');
    const dJson = document.getElementById('btn-download-json');
    const dImg = document.getElementById('btn-download-img');
    const dRest = document.getElementById('btn-reset-app');

    if (dCsv) {
      // Re-bind to ensure fresh closures
      dCsv.replaceWith(dCsv.cloneNode(true));
      document.getElementById('btn-download-csv').addEventListener('click', triggerCSVLocalDownload);
    }
    if (dJson) {
      dJson.replaceWith(dJson.cloneNode(true));
      document.getElementById('btn-download-json').addEventListener('click', triggerJSONLocalDownload);
    }
    if (dImg) {
      dImg.replaceWith(dImg.cloneNode(true));
      document.getElementById('btn-download-img').addEventListener('click', triggerGraphLocalDownload);
    }
    if (dRest) {
      dRest.replaceWith(dRest.cloneNode(true));
      document.getElementById('btn-reset-app').addEventListener('click', handleExperimentReset);
    }
  }

  function triggerCSVLocalDownload() {
    try {
      const csvContent = generateCSVData();
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const dlLink = document.createElement('a');
      dlLink.href = URL.createObjectURL(blob);
      dlLink.setAttribute('download', `nine_dots_results_${participantID}_${Date.now()}.csv`);
      document.body.appendChild(dlLink);
      dlLink.click();
      document.body.removeChild(dlLink);
      showNotice("Сводная ведомость CSV успешно сохранена!", "success");
    } catch (e) {
      showNotice("Не удалось экспортировать CSV файл локально.", "error");
    }
  }

  function triggerJSONLocalDownload() {
    try {
      const jsonContent = generateJSONString();
      const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
      const dlLink = document.createElement('a');
      dlLink.href = URL.createObjectURL(blob);
      dlLink.setAttribute('download', `nine_dots_results_${participantID}_${Date.now()}.json`);
      document.body.appendChild(dlLink);
      dlLink.click();
      document.body.removeChild(dlLink);
      showNotice("Сенсорные данные JSON успешно сохранены!", "success");
    } catch (e) {
      showNotice("Не удалось экспортировать JSON файл.", "error");
    }
  }

  function triggerGraphLocalDownload() {
    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = window.innerWidth;
      exportCanvas.height = window.innerHeight;
      const xCtx = exportCanvas.getContext('2d');

      // White base backplate
      xCtx.fillStyle = '#ffffff';
      xCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

      // Sizing variables aligned
      const cx = exportCanvas.width / 2;
      const cy = exportCanvas.height / 2;
      const startX = cx - NINE_DOTS_SIZE / 2;
      const startY = cy - NINE_DOTS_SIZE / 2;

      // Render 9 black dots
      xCtx.fillStyle = '#000000';
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          xCtx.beginPath();
          xCtx.arc(startX + NINE_DOTS_PADDING + c * NINE_DOTS_SPACING, startY + NINE_DOTS_PADDING + r * NINE_DOTS_SPACING, DOT_RADIUS, 0, Math.PI * 2);
          xCtx.fill();
        }
      }

      // Overlay trials tracks
      const lastTrial = state.allTrials[state.allTrials.length - 1];
      if (lastTrial && lastTrial.points.length > 1) {
        const pts = lastTrial.points;
        xCtx.beginPath();
        xCtx.lineCap = 'round';
        xCtx.lineJoin = 'round';
        xCtx.strokeStyle = BRUSH_COLOR;
        xCtx.lineWidth = BRUSH_WIDTH;
        xCtx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          xCtx.lineTo(pts[i].x, pts[i].y);
        }
        xCtx.stroke();
      }

      // Download trigger
      const imgURI = exportCanvas.toDataURL('image/png');
      const dlLink = document.createElement('a');
      dlLink.href = imgURI;
      dlLink.setAttribute('download', `nine_dots_solution_${participantID}_${Date.now()}.png`);
      document.body.appendChild(dlLink);
      dlLink.click();
      document.body.removeChild(dlLink);
      showNotice("Трасса решения сохранена как PNG графическая схема!", "success");
    } catch (e) {
      showNotice("Ошибка при генерации графической траектории.", "error");
    }
  }

  function handleExperimentReset() {
    state.appState = 'SELECT';
    state.finishReason = null;
    state.elapsedTime = 0;
    state.trainingStep = 1;
    state.surveyStep = 0;
    state.isLocked = false;
    state.attentionPassed = false;
    state.allTrials = [];
    state.currentTrialNumber = 1;
    
    state.surveyAnswers = {
      solvedBefore: null,
      insight: null,
      Удовольствие: 50,
      Удивление: 50,
      Внезапность: 50,
      Облегчение: 50,
      Уверенность: 50,
      Драйв: 50,
      gender: null,
      age: ""
    };

    if (state.timerInterval) clearInterval(state.timerInterval);
    
    renderActiveScreen();
  }

  // --- Dynamic Alerts overlay notification ---
  function showNotice(text, type = 'info') {
    const alertBox = document.getElementById('notice-toast');
    if (!alertBox) return;

    alertBox.innerText = text;
    alertBox.className = `fixed bottom-6 left-1/2 -translate-x-1/2 px-6 py-4 rounded-xl font-bold text-white shadow-2xl z-50 transition-all font-sans-custom ${
      type === 'error' ? 'bg-red-600' : type === 'success' ? 'bg-emerald-600' : 'bg-gray-800'
    }`;
    
    setTimeout(() => {
      alertBox.className = 'hidden';
    }, 4500);
  }

  // Bind initial screens routing upon startup
  renderActiveScreen();
});
