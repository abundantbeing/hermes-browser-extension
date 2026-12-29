import js from '@eslint/js';
import security from 'eslint-plugin-security';
import modelLockRecheck from './scripts/eslint-rules/model-lock-recheck.mjs';

export default [
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
  },

  js.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        // Browser extension APIs
        chrome: 'readonly',
        // Web standards
        document: 'readonly',
        window: 'readonly',
        globalThis: 'readonly',
        location: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        fetch: 'readonly',
        Headers: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        console: 'readonly',
        performance: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        DOMParser: 'readonly',
        MutationObserver: 'readonly',
        ResizeObserver: 'readonly',
        IntersectionObserver: 'readonly',
        IntersectionObserverEntry: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        Blob: 'readonly',
        File: 'readonly',
        FileList: 'readonly',
        FileReader: 'readonly',
        FormData: 'readonly',
        DOMException: 'readonly',
        Event: 'readonly',
        CustomEvent: 'readonly',
        MediaRecorder: 'readonly',
        WebSocket: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        atob: 'readonly',
        btoa: 'readonly',
        structuredClone: 'readonly',
        crypto: 'readonly',
        queueMicrotask: 'readonly',
        createImageBitmap: 'readonly',
        Node: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-console': 'off',
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-template': 'error',
      'template-curly-spacing': ['warn', 'never'],
      'no-throw-literal': 'warn',
      'prefer-object-spread': 'warn',
    },
  },

  {
    files: ['scripts/**', 'tests/**'],
    languageOptions: {
      globals: {
        // Node.js globals
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        require: 'readonly',
        module: 'readonly',
        exports: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        global: 'readonly',
      },
    },
  },

  {
    files: ['scripts/**', 'tests/**'],
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^(assert|test)$' }],
    },
  },

  {
    files: ['extension/lib/**'],
    ignores: ['extension/lib/inline-assist-look.mjs'],
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },

  // Security regression rules: flag dangerous patterns (eval, non-literal
  // regexp, ReDoS-susceptible regexes, object injection, trojan-source
  // bidi characters) on new code. Recommended set runs at warn so existing
  // noise does not block development; eval is hard-banned because the
  // extension must never execute dynamically constructed code.
  {
    files: ['extension/**/*.js', 'extension/**/*.mjs', 'scripts/**/*.mjs', 'tests/**/*.mjs'],
    ...security.configs.recommended,
    rules: {
      ...security.configs.recommended.rules,
      'security/detect-eval-with-expression': 'error',
      'no-new-func': 'error',
    },
  },

  // Lessons kept as rules: each one shipped as a bug once. Add one with every fix that a rule can catch.
  {
    files: ['extension/**/*.js', 'extension/**/*.mjs', 'scripts/**/*.mjs', 'tests/**/*.mjs'],
    rules: {
      'linebreak-style': ['error', 'unix'],
    },
  },
  {
    files: ['extension/**/*.js', 'extension/**/*.mjs'],
    plugins: { hbe: { rules: { 'model-lock-recheck': modelLockRecheck } } },
    rules: {
      'hbe/model-lock-recheck': 'error',
      'no-restricted-syntax': ['error',
        {
          selector: 'Literal[value=/scrollbar-gutter/], TemplateElement[value.raw=/scrollbar-gutter/]',
          message: 'No area keeps a strip for a scrollbar: float the thumb with attachOverlayScrollbar (lib/overlay-scrollbar.mjs).',
        },
        {
          selector: 'CallExpression[callee.name="setTarget"] > MemberExpression.arguments[property.name="target"]',
          message: 'Inside a shadow root event.target is only the host: pass eventOrigin(event).',
        },
        {
          selector: 'CallExpression[callee.name="setTarget"] > MemberExpression.arguments[object.name="document"][property.name="activeElement"]',
          message: 'document.activeElement stops at a shadow root host: follow shadowRoot.activeElement down to the field.',
        },
        {
          selector: 'FunctionDeclaration[id.name="foreignAppSessionSource"] Identifier[name="BOT_CHAT_TITLE"]',
          message: 'A chat another Hermes app owns is refused whatever its title: the Bot Chat title only guards forking, so keep it out of foreignAppSessionSource.',
        },
        {
          selector: 'FunctionDeclaration[id.name=/Recovery$/] CallExpression[callee.name="beginHermesBrowserDraft"]',
          message: 'A recovery offer opens a new chat through startFreshBrowserDraft, which leaves Bot Mode first; a draft opened directly hides behind the bot.',
        },
        {
          selector: 'CallExpression[callee.name="apiFetch"] > TemplateLiteral[quasis.1.value.raw="/model"]:not(FunctionDeclaration[id.name="requestSessionModelLock"] *)',
          message: 'Write a session model lock only through requestSessionModelLock, which leaves chats another Hermes app owns untouched.',
        },
        {
          selector: 'FunctionDeclaration[id.name="requestSessionModelLock"] CallExpression[callee.name="sessionBelongsToAnotherApp"]',
          message: 'The local session list can miss a chat or hold a restored row: before writing a model lock, ask Hermes who owns the chat with sessionIsOwnedByAnotherApp.',
        },
        {
          selector: 'FunctionDeclaration[id.name="ensureActiveSessionModelLockOrThrow"] CallExpression[callee.name="ensureActiveSessionModelLockOrThrow"]',
          message: 'A send whose pick or connection changed must stop, not retry: a retry can follow a new gateway or chat with the old draft.',
        },
        {
          selector: 'FunctionDeclaration[id.name="executeNativeBrowserCommand"] CallExpression[callee.name="beginHermesBrowserDraft"]:not(IfStatement[test.callee.name="isBotModeEngaged"] > BlockStatement.alternate *)',
          message: 'A command that opens a new chat must check isBotModeEngaged() first and offer openBotModeLeaveDialog(); a draft opened directly hides behind the bot.',
        },
        {
          selector: 'CallExpression[callee.name="chooseOpenSessionTransport"] > ObjectExpression:not(:has(> Property[key.name="ownedByAnotherApp"]))',
          message: 'Pass ownedByAnotherApp: a chat Hermes Desktop, the TUI or the CLI started can only be continued over the Hermes Web socket.',
        },
        {
          selector: 'CallExpression[callee.name=/^(showStoredTurnReasoning|fillAwaitingVideoCardsFromDashboard)$/] Property[key.name="replyText"][value.name="finalAnswer"]',
          message: 'Stored rows hold the reply with its recovered image markdown: pass replyText from finalAnswerForStorage, or a turn with recovered images never matches its stored row.',
        },
      ],
    },
  },

  {
    files: ['scripts/**/*.mjs'],
    rules: {
      'no-restricted-syntax': ['error',
        {
          selector: 'CallExpression[callee.property.name="openSync"][arguments.1.value=/x/], CallExpression[callee.name="openSync"][arguments.1.value=/x/]',
          message: 'An exclusive file opened empty can be read before it is written: build it in a staged file and link it into place (createWithContent in scripts/hermes-review-queue.mjs).',
        },
        {
          selector: 'CallExpression[callee.property.name=/^(renameSync|unlinkSync|rmSync)$/][arguments.0.type="Identifier"][arguments.0.name=/(lock|guard|claim)/i]:not(FunctionDeclaration[id.name=/^(removeIfOwned|removeClaims|removeDeadLegacyGuard)$/] *)',
          message: 'A lock or claim judged from an earlier read may belong to someone else by now: remove it only through removeIfOwned or removeClaims, and take over a dead owner with reclaimDeadOwner in scripts/hermes-review-queue.mjs.',
        },
        {
          selector: 'TemplateLiteral[quasis.0.value.raw=/\\.reclaim\\./]:not(FunctionDeclaration[id.name="reclaimClaimPath"] *), TemplateLiteral[quasis.1.value.raw=/\\.reclaim\\./]:not(FunctionDeclaration[id.name="reclaimClaimPath"] *)',
          message: 'Build reclaim claim names only with reclaimClaimPath, so a chain of dead owners can never grow a name past the filesystem limit.',
        },
        {
          selector: 'CallExpression[callee.name="removeClaims"]:not([arguments.0.type="ConditionalExpression"])',
          message: 'Clear the claims ahead of yours only once the lock is replaced or has moved on: pass `settled ? claims : claims.slice(-1)`.',
        },
      ],
    },
  },

  {
    ignores: [
      'dist/',
      'artifacts/',
      'node_modules/',
      '.gitnexus/',
      '.hermes/',
      'backups/',
      'tmp/',
      'docs/',
      'extension/lib/vendor/', // third-party, byte-for-byte pinned copies (see vendor README)
    ],
  },
];
