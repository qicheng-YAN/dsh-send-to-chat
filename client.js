/**
 * Send to chat — put a file, a folder, or a selected passage of a document
 * into the current conversation.
 *
 * Browser half of the bundle. It adds context-menu actions to the `file` and
 * `directory` targets already produced by the workspace file tree and by the
 * document preview path label, and feeds private targets from a
 * document-level contextmenu listener for three more shapes:
 *
 * - a text selection inside a preview body (path plus the source line range);
 * - a selection inside a `<textarea>` inside an element that declares
 *   `data-send-to-chat-path` (line numbers are counted from the value);
 * - any element that declares `data-send-to-chat-path` (plus optional
 *   `data-send-to-chat-kind="directory"`), so custom panels such as the
 *   config menu can hand their rows over without a build-time dependency.
 *
 * Every action inserts one atomic quote chip carrying the absolute path (plus
 * the source line range for a selection) into the composer of the session, so
 * the user keeps control: the chip is read-only, removable from its own close
 * control, and nothing is sent until the user submits.
 */
window.__ModuleLoader__.load({
  id: '@qicheng-yan/dsh-send-to-chat',
  factory(require) {
    const React = require('react')
    /** Locale namespace owned by this plugin. */
    const NS = 'send-to-chat'
    /** Where these actions sit among the other context-menu contributions. */
    const MENU_ORDER = 60
    const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'
    /** Preview-body marker rendered by the document preview plugin. */
    const BODY_SELECTOR = '[data-textpreview-body]'
    /** Attribute any host or plugin can set to make an element sendable. */
    const PATH_ATTR = 'data-send-to-chat-path'
    const KIND_ATTR = 'data-send-to-chat-kind'
    /** Glyph keys registered into the shared `contextMenu.icon` slot. */
    const ICON_SEND = 'send-to-chat.send'
    const ICON_COPY = 'send-to-chat.copy'

    const GLYPH_PROPS = {
      viewBox: '0 0 24 24',
      width: 16,
      height: 16,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    }

    /** Document with an outbound arrow, matching the bundle icon. */
    function SendGlyph() {
      return React.createElement(
        'svg',
        GLYPH_PROPS,
        React.createElement('path', { key: 'sheet', d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4' }),
        React.createElement('path', { key: 'fold', d: 'M14 3v5h5' }),
        React.createElement('path', { key: 'arrow', d: 'M12.5 18h8.5M18 15l3 3-3 3' })
      )
    }

    /** Two overlapping sheets, matching the copy action. */
    function CopyGlyph() {
      return React.createElement(
        'svg',
        GLYPH_PROPS,
        React.createElement('rect', { key: 'back', x: '9', y: '9', width: '11', height: '11', rx: '2' }),
        React.createElement('path', { key: 'front', d: 'M15 5H6a2 2 0 0 0-2 2v9' })
      )
    }

    const zh = {
      'menu.copy': '复制',
      'menu.copyPath': '复制路径',
      'menu.failedLabel': '发送失败',
      'menu.send': '发送到DSH',
      'notice.busy': '输入框正在发送中，请稍后再试',
      'notice.copied': '已复制到剪贴板',
      'notice.copyFailed': '复制失败',
      'notice.inserted': '已插入到输入框',
      'notice.noInput': '当前对话没有可用的输入框',
      'notice.noSession': '找不到对应的对话',
      'notice.sendFailed': '发送失败：{error}',
      'text.directory': '{path}',
      'text.file': '{path}',
      'text.fileLine': '{path}（第 {line} 行）',
      'text.selection': '{path}（第 {range} 行）',
      'text.selectionNoRange': '{path}',
      'text.page': '{path}（第 {range} 页）',
      'text.pageLines': '{path}（第 {page} 页 第 {range} 行）',
      'text.sheet': '{path}（{where}）',
      'notice.moved': '引用的文件位置已变化：{path}',
      'notice.notFound': '该位置的引用无法找到',
      'notice.outsideWorkspace': '该文件夹不在当前会话工作区内',
      'notice.openFailed': '无法打开引用的位置',
      'notice.openMoved': '打开新位置',
    }

    const en = {
      'menu.copy': 'Copy',
      'menu.copyPath': 'Copy path',
      'menu.failedLabel': 'Send failed',
      'menu.send': 'Send to DSH',
      'notice.busy': 'The composer is sending; try again in a moment',
      'notice.copied': 'Copied to clipboard',
      'notice.copyFailed': 'Copy failed',
      'notice.inserted': 'Inserted into the composer',
      'notice.noInput': 'This conversation has no composer',
      'notice.noSession': 'No conversation found',
      'notice.sendFailed': 'Send failed: {error}',
      'text.directory': '{path}',
      'text.file': '{path}',
      'text.fileLine': '{path} (line {line})',
      'text.selection': '{path} (lines {range})',
      'text.selectionNoRange': '{path}',
      'text.page': '{path} (pages {range})',
      'text.pageLines': '{path} (page {page}, lines {range})',
      'text.sheet': '{path} ({where})',
      'notice.moved': 'The referenced file has moved: {path}',
      'notice.notFound': 'The referenced location could not be found',
      'notice.outsideWorkspace': 'That folder is outside this session workspace',
      'notice.openFailed': 'Could not open the referenced location',
      'notice.openMoved': 'Open new location',
    }


    /** Fill `{name}` placeholders; unknown placeholders stay verbatim. */
    function interpolate(text, params) {
      if (params === undefined) return text
      return text.replace(/\{(\w+)\}/gu, (match, key) =>
        Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
      )
    }

    function messageOf(error) {
      if (error instanceof Error) return error.message
      return String(error)
    }

    function isAbsolutePath(value) {
      return /^[A-Za-z]:[\\/]/u.test(value) || value.startsWith('/') || value.startsWith('\\')
    }

    function joinPath(root, path) {
      const base = typeof root === 'string' ? root.replace(/\\/gu, '/').replace(/\/+$/u, '') : ''
      const tail = typeof path === 'string' ? path.replace(/\\/gu, '/').replace(/^\/+/u, '') : ''
      if (base === '') return tail
      if (tail === '') return base
      return `${base}/${tail}`
    }

    /** Render a resolved path in the platform's own separator style. */
    function displayPath(value) {
      const windows = /^[A-Za-z]:[\\/]/u.test(value)
        || value.startsWith('\\\\')
        || value.startsWith('//')
        || value.startsWith('\\')
      return windows ? value.replace(/\//gu, '\\') : value
    }

    /** Decode a `dsh-resource://file/…` address into its scope and path. */
    function parseFileAddress(address) {
      if (typeof address !== 'string' || !address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
      const cut = address.search(/[?#]/u)
      const body = address.slice(FILE_ADDRESS_PREFIX.length, cut === -1 ? undefined : cut)
      const segments = body.split('/')
      const scope = segments.shift()
      try {
        if (scope === 'session') {
          const sessionId = segments.shift()
          if (sessionId === undefined || sessionId === '' || segments.length === 0) return undefined
          return {
            scope,
            sessionId: decodeURIComponent(sessionId),
            path: segments.map(decodeURIComponent).join('/'),
          }
        }
        if (scope === 'absolute') {
          const unc = segments[0] === '' && segments.length > 1
          const parts = (unc ? segments.slice(1) : segments).map(decodeURIComponent)
          if (parts.length === 0 || parts[0] === '') return undefined
          return { scope, path: unc ? `//${parts.join('/')}` : parts.join('/') }
        }
      } catch {
        return undefined
      }
      return undefined
    }

    function formatRange(lines) {
      return lines.start === lines.end ? String(lines.start) : `${lines.start}-${lines.end}`
    }

    /**
     * Read one quoted reference back into a path and a locator. The quote text
     * is the human-readable form `selectionMessage` writes, so the locators
     * that builder produces are the ones recognised here.
     */
    function parseReference(text) {
      const source = typeof text === 'string' ? text.trim() : ''
      const match = /^((?:[A-Za-z]:[\\/]|\\\\|\/)[^\n]*?)\s*(?:（\s*([^）]*)\s*）|\(\s*([^)]*)\s*\))?\s*$/u.exec(source)
      if (match === null) return undefined
      const path = match[1].trim()
      if (path === '') return undefined
      const locator = (match[2] ?? match[3] ?? '').trim()
      const reference = { path }
      if (/^[^\s!（）()]+![A-Za-z]+\d+(?::[A-Za-z]+\d+)?$/u.test(locator)) reference.sheet = locator
      const pages = /第\s*(\d+)\s*(?:-\s*(\d+)\s*)?页/u.exec(locator)
      if (pages !== null) reference.page = Number(pages[1])
      const rows = /第\s*(\d+)\s*(?:-\s*(\d+)\s*)?行/u.exec(locator)
      if (rows !== null) reference.line = Number(rows[1])
      return reference
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'send-to-chat: dictionaries')
      const translate = ctx.locale.bind(NS)
      const say = (key, params) => {
        let text
        try {
          text = translate(key)
        } catch {
          text = undefined
        }
        return interpolate(typeof text === 'string' ? text : key, params)
      }

      const menus = ctx.contextMenus
      const sessions = ctx.sessions
      const sidebarRight = ctx.sidebarRight
      if (menus === undefined) {
        console.error('[send-to-chat] context menu service unavailable')
        return
      }

      /** Payload captured by the last selection right-click, read by the menu. */
      let pendingSelection

      /**
       * Headless occupant of the composer dock. The public composer face is a
       * Slot standard prop, so one rendered cell per Session is the supported
       * way to reach it; the menu actions read the captured facade.
       */
      const composers = new Map()
      let latestComposer = undefined

      function ComposerBridge(props) {
        const draft = props.useInput === undefined ? '' : props.useInput((state) => state.draft)
        const phase = props.useInput === undefined ? 'plain' : props.useInput((state) => state.phase)
        const { sessionId, inputActions } = props
        if (typeof sessionId === 'string' && inputActions !== undefined) {
          const entry = { sessionId, actions: inputActions, draft, phase }
          composers.set(sessionId, entry)
          latestComposer = entry
        }
        React.useEffect(
          () => () => {
            if (composers.get(sessionId)?.actions === inputActions) {
              composers.delete(sessionId)
            }
            if (latestComposer !== undefined && latestComposer.sessionId === sessionId) {
              latestComposer = undefined
            }
          },
          [sessionId]
        )
        return null
      }

      /**
       * Composer of `sessionId`, else the only mounted one: a right pane can keep
       * pointing at a Session the main page already replaced, and the visible
       * composer is what the user means by "the input box".
       */
      function composerFor(sessionId) {
        const exact = sessionId === undefined ? undefined : composers.get(sessionId)
        if (exact !== undefined) return exact
        if (composers.size === 1) return composers.values().next().value
        if (latestComposer !== undefined && composers.get(latestComposer.sessionId) === latestComposer) {
          return latestComposer
        }
        return undefined
      }

      const slots = ctx.slots
      if (slots !== undefined) {
        slots.inject('conversation.input.dock', () =>
          slots.register(
            { name: 'conversation.input.dock', id: 'send-to-chat.bridge', order: 1000 },
            ComposerBridge
          )
        )
        // Glyphs so the menu rows carry an icon instead of a bare label.
        slots.inject('contextMenu.icon', function* () {
          yield slots.register({ name: 'contextMenu.icon', key: ICON_SEND }, SendGlyph)
          yield slots.register({ name: 'contextMenu.icon', key: ICON_COPY }, CopyGlyph)
        })
      }

      /** Whether `path` is the workspace root or sits under it. */
      function insideTree(workspace, path) {
        const normalize = (value) => String(value ?? '').replace(/\\/gu, '/').replace(/\/+$/u, '')
        const root = normalize(workspace)
        const target = normalize(path)
        if (root === '' || target === '') return true
        return target === root || target.toLowerCase().startsWith(root.toLowerCase() + '/')
      }

      function sessionCwd(sessionId) {
        try {
          return sessions?.list?.getSnapshot?.()?.byId?.[sessionId]?.cwd
        } catch {
          return undefined
        }
      }

      /** Session that owns the pane holding `node`, if the pane exposes one. */
      function sessionFor(node) {
        const conversation = node.closest('[data-conversation-session]')
        const fromConversation = conversation === null ? undefined : conversation.getAttribute('data-conversation-session')
        if (typeof fromConversation === 'string' && fromConversation !== '') return fromConversation
        const pane = node.closest('[data-sidebar-right-session]')
        const fromPane = pane === null ? undefined : pane.getAttribute('data-sidebar-right-session')
        if (typeof fromPane === 'string' && fromPane !== '') return fromPane
        try {
          const target = sidebarRight?.focusedTarget?.(node)
          if (target !== undefined && typeof target.sessionId === 'string') return target.sessionId
        } catch {
          // Fall through: the caller decides what to do without a session.
        }
        return undefined
      }

      /** Path declared on the nearest ancestor that advertises itself. */
      function pathHolderFor(node) {
        const holder = node.closest(`[${PATH_ATTR}]`)
        if (holder === null) return undefined
        const path = holder.getAttribute(PATH_ATTR)
        if (typeof path !== 'string' || path === '') return undefined
        return {
          path: displayPath(path),
          kind: holder.getAttribute(KIND_ATTR) === 'directory' ? 'directory' : 'file',
        }
      }

      /** Absolute, display-ready path for a workspace-relative or absolute input. */
      function resolvePath(sessionId, path) {
        const raw = typeof path === 'string' ? path : ''
        const absolute = isAbsolutePath(raw) ? raw.replace(/\\/gu, '/') : joinPath(sessionCwd(sessionId), raw)
        return absolute === '' ? '' : displayPath(absolute)
      }

      /**
       * Append one message to the Session's composer draft. Nothing is sent:
       * the user keeps the text in the composer and adds their own prompt.
       */
      function insertToComposer(sessionId, text) {
        const entry = composerFor(sessionId)
        if (entry === undefined) {
          menus.notify(say('notice.noInput'), false)
          return false
        }
        if (entry.phase !== 'plain') {
          menus.notify(say('notice.busy'), false)
          return false
        }
        try {
          // A quote chip is atomic: the user edits around it, never inside it.
          if (typeof entry.actions.insertQuote === "function") {
            if (entry.actions.insertQuote(text) !== true) throw new Error("insertQuote rejected")
          } else {
            const existing = typeof entry.draft === "string" ? entry.draft : ""
            entry.actions.setDraft(existing.trim() === "" ? text : `${existing.replace(/\s+$/u, "")}\n\n${text}`)
          }
          entry.actions.focus?.()
          menus.notify(say('notice.inserted'), true)
          return true
        } catch (error) {
          console.error('[send-to-chat] insert failed', error)
          menus.notify(say('notice.sendFailed', { error: messageOf(error) }), false)
          return false
        }
      }

      ctx.effect(
        () =>
          menus.register({
            id: 'send-to-chat.file',
            target: 'file',
            order: MENU_ORDER,
            resolve: ({ sessionId, path, line }) => {
              const absolute = resolvePath(sessionId, path)
              if (absolute === '') return []
              const text =
                typeof line === 'number'
                  ? say('text.fileLine', { line: String(line), path: absolute })
                  : say('text.file', { path: absolute })
              return [
                {
                  id: 'send-to-chat.file.send',
                  label: say('menu.send'),
                  icon: { key: ICON_SEND },
                  failureLabel: say('menu.failedLabel'),
                  run: () => insertToComposer(sessionId, text),
                },
              ]
            },
          }),
        'send-to-chat: file menu'
      )

      ctx.effect(
        () =>
          menus.register({
            id: 'send-to-chat.directory',
            target: 'directory',
            order: MENU_ORDER,
            resolve: ({ sessionId, path }) => {
              const absolute = resolvePath(sessionId, path)
              if (absolute === '') return []
              return [
                {
                  id: 'send-to-chat.directory.send',
                  label: say('menu.send'),
                  icon: { key: ICON_SEND },
                  failureLabel: say('menu.failedLabel'),
                  run: () => insertToComposer(sessionId, say('text.directory', { path: absolute })),
                },
              ]
            },
          }),
        'send-to-chat: directory menu'
      )

      ctx.effect(
        () =>
          menus.register({
            id: 'send-to-chat.path',
            target: 'send-to-chat-path',
            order: MENU_ORDER,
            resolve: (payload) => {
              if (payload === undefined || typeof payload.path !== 'string') return []
              const shown = displayPath(payload.path)
              const sendText =
                payload.kind === 'directory'
                  ? say('text.directory', { path: shown })
                  : say('text.file', { path: shown })
              return [
                {
                  id: 'send-to-chat.path.send',
                  label: say('menu.send'),
                  icon: { key: ICON_SEND },
                  failureLabel: say('menu.failedLabel'),
                  run: () => insertToComposer(payload.sessionId, sendText),
                },
                {
                  id: 'send-to-chat.path.copy',
                  label: say('menu.copyPath'),
                  icon: { key: ICON_COPY },
                  run: async () => {
                    try {
                      await navigator.clipboard.writeText(shown)
                      menus.notify(say('notice.copied'), true)
                    } catch (error) {
                      console.error('[send-to-chat] copy failed', error)
                      menus.notify(say('notice.copyFailed'), false)
                    }
                  },
                },
              ]
            },
          }),
        'send-to-chat: declared path menu'
      )

      ctx.effect(
        () =>
          menus.register({
            id: 'send-to-chat.selection',
            target: 'selection',
            order: MENU_ORDER,
            resolve: () => {
              const payload = pendingSelection
              if (payload === undefined) return []
              return [
                {
                  id: 'send-to-chat.selection.send',
                  label: say('menu.send'),
                  icon: { key: ICON_SEND },
                  failureLabel: say('menu.failedLabel'),
                  run: () => insertToComposer(payload.sessionId, selectionMessage(payload, say)),
                },
                {
                  id: 'send-to-chat.selection.copy',
                  label: say(payload.copyLabel ?? 'menu.copy'),
                  icon: { key: ICON_COPY },
                  run: async () => {
                    try {
                      await navigator.clipboard.writeText(payload.text)
                      menus.notify(say('notice.copied'), true)
                    } catch (error) {
                      console.error('[send-to-chat] copy failed', error)
                      menus.notify(say('notice.copyFailed'), false)
                    }
                  },
                },
              ]
            },
          }),
        'send-to-chat: selection menu'
      )

      ctx.effect(() => {
        const openSelection = (event, payload) => {
          pendingSelection = payload
          // Preview bodies and editors keep their own right-click menus; the
          // capture phase plus stopPropagation keeps the two apart.
          event.preventDefault()
          event.stopPropagation()
          menus.open(
            { kind: 'selection', value: { at: Date.now() } },
            { x: event.clientX, y: event.clientY },
            { button: 'right' }
          )
        }

        const openPath = (event, sessionId, holder) => {
          event.preventDefault()
          event.stopPropagation()
          menus.open(
            { kind: 'send-to-chat-path', value: { sessionId, path: holder.path, kind: holder.kind } },
            { x: event.clientX, y: event.clientY },
            { button: 'right' }
          )
        }

        const onContextMenu = (event) => {
          const target = event.target
          const node = target instanceof Element ? target : target?.parentElement
          if (!(node instanceof Element)) return

          /* A panel that draws its own menu (and already offers this action)
             marks its rows; stepping aside keeps one menu per surface. */
          if (node.closest('[data-send-to-chat-skip]') !== null) return

          const editor = node.closest('textarea')
          if (editor !== null) {
            // A textarea holds the whole document, so the selection offsets
            // give exact source lines once the row declares its path.
            const holder = pathHolderFor(node)
            if (holder === undefined) return
            const sessionId = sessionFor(node)
            if (sessionId === undefined) return
            const payload = textareaSelection(editor, holder.path, sessionId)
            if (payload === undefined) return
            openSelection(event, payload)
            return
          }

          const body = node.closest(BODY_SELECTOR)
          if (body !== null) {
            const payload = previewSelection(node, body)
            if (payload !== undefined) {
              openSelection(event, payload)
              return
            }
            // No text selection (an image-only page, or a click on the canvas):
            // still offer the page itself as the locator.
            const page = node.closest('[data-pdf-page]')
            if (page !== null) {
              const pagePayload = pageSelection(body, page, node)
              if (pagePayload !== undefined) openSelection(event, pagePayload)
              return
            }
          }

          const sheet = node.closest('[data-excel-preview]')
          if (sheet !== null) {
            // A workbook is a canvas: there is no text selection to quote, so the
            // active sheet and cell range stand in for the missing line numbers.
            const payload = sheetSelection(sheet)
            if (payload !== undefined) openSelection(event, payload)
            else event.preventDefault()
            return
          }

          const holder = pathHolderFor(node)
          if (holder === undefined) return
          const sessionId = sessionFor(node)
          if (sessionId === undefined) return
          openPath(event, sessionId, holder)
        }

        window.addEventListener('contextmenu', onContextMenu, true)
        return () => window.removeEventListener('contextmenu', onContextMenu, true)
      }, 'send-to-chat: right-click capture')

      /**
       * Jump from a quote back to what it names. The composer chip and the sent
       * message render the same text, so one listener serves both.
       */
      ctx.effect(() => {
        const onActivate = (event) => {
          const target = event.target
          const node = target instanceof Element ? target : target === null || target === undefined ? undefined : target.parentElement
          if (!(node instanceof Element)) return
          if (node.closest('button') !== null) return
          const quote = node.closest('[data-composer-quote], [data-quote-preview]')
          if (quote === null) return
          const sessionId = sessionFor(quote)
          if (sessionId === undefined) return
          const reference = parseReference(quote.textContent)
          if (reference === undefined) return
          openReference(sessionId, reference).catch((error) => {
            console.error('[send-to-chat] opening the reference failed', error)
          })
        }
        window.addEventListener('click', onActivate, true)
        return () => window.removeEventListener('click', onActivate, true)
      }, 'send-to-chat: reference activation')

      const SHEET_TIMEOUT = 10000
      const SHEET_STEP_DELAY = 24

      /** Column letters ("D") to a zero-based column index. */
      function columnIndex(letters) {
        let index = 0
        for (const character of letters.toUpperCase()) index = index * 26 + (character.charCodeAt(0) - 64)
        return index - 1
      }

      /** "B2" to {column, row}, both zero-based. */
      function cellOf(text) {
        const matched = /^([A-Za-z]+)([0-9]+)$/u.exec(String(text ?? '').trim())
        return matched === null ? undefined : { column: columnIndex(matched[1]), row: Number(matched[2]) - 1 }
      }

      /** "B2:D5" (or "B2") to its two corners. */
      function rangeOf(text) {
        const parts = String(text ?? '').split(':')
        const from = cellOf(parts[0])
        const to = cellOf(parts[1] ?? parts[0])
        return from === undefined || to === undefined ? undefined : { from, to }
      }

      /** What the workbook says is selected right now. */
      function selectedRange(host) {
        const box = host.querySelector('.fortune-name-box')
        return rangeOf(box === null ? '' : box.textContent)
      }

      /** The workbook document element that owns the keyboard. */
      function sheetArea(host) {
        return host.querySelector('.fortune-cell-area') ?? host.querySelector('.fortune-sheet-canvas')
      }

      /** Select \`Sheet1!B2:D5\` in the workbook once its canvas is on screen. */
      function selectInWorkbook(address) {
        const matched = /^(?<sheet>[^!]+)!(?<range>.+)$/u.exec(address.trim())
        if (matched === null || matched.groups === undefined) return
        const wanted = rangeOf(matched.groups.range)
        if (wanted === undefined) return
        const started = Date.now()
        const attempt = () => {
          const host = document.querySelector('[data-excel-preview]')
          const area = host === null ? null : sheetArea(host)
          if (area === null || host === null) {
            if (Date.now() - started < SHEET_TIMEOUT) window.setTimeout(attempt, 250)
            return
          }
          activateSheet(host, matched.groups.sheet)
          window.setTimeout(() => { moveAndExtend(host, area, wanted) }, 200)
        }
        attempt()
      }

      /** Click the named sheet tab when another sheet is active. */
      function activateSheet(host, sheet) {
        const active = host.querySelector('.luckysheet-sheets-item-active')
        if (active !== null && (active.textContent ?? '').trim() === sheet) return
        const tab = Array.from(host.querySelectorAll('.luckysheet-sheets-item')).find((item) => (item.textContent ?? '').trim() === sheet)
        if (tab !== undefined) tab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
      }

      /** One arrow key on whatever the workbook made active. */
      function pressArrow(area, key, shiftKey) {
        const codes = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }
        const element = document.activeElement ?? area
        const options = { key, code: key, keyCode: codes[key], which: codes[key], shiftKey: shiftKey === true, bubbles: true, cancelable: true }
        element.dispatchEvent(new KeyboardEvent('keydown', options))
        element.dispatchEvent(new KeyboardEvent('keyup', options))
      }

      const settle = (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms) })

      /** A synthetic click on the grid, after taking the focus back from the name box. */
      function clickInSheet(area, x, y) {
        const active = document.activeElement
        if (active !== null && active !== area && typeof active.blur === 'function') active.blur()
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
          const options = { bubbles: true, cancelable: true, clientX: Math.round(x), clientY: Math.round(y), button: 0 }
          area.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, options) : new MouseEvent(type, options))
        }
      }

      /**
       * Walk the selection to the range with the arrow keys. The name box is the
       * ground truth: every step re-reads it, so a swallowed key self-corrects
       * and the walk needs no knowledge of row heights, column widths or zoom.
       */
      async function moveAndExtend(host, area, wanted) {
        const rect = area.getBoundingClientRect()
        clickInSheet(area, rect.left + 8, rect.top + 8)
        await settle(150)
        const reach = selectedRange(host)
        if (reach !== undefined && (Math.abs(wanted.from.column - reach.from.column) > 7 || Math.abs(wanted.from.row - reach.from.row) > 1200)) {
          // Columns cannot walk past the sheet's frozen panes, so a target far to
          // the right is left alone; rows are cheap and safe, hence the wide bound.
          menus.notify(say('notice.outOfReach'), false)
          return
        }
        // Keys are batched: a few dozen per round keeps a far cell quick, while
        // re-reading the name box every round repairs any key the grid drops.
        for (let round = 0; round < 80; round += 1) {
          const current = selectedRange(host)
          if (current === undefined) break
          const column = wanted.from.column - current.from.column
          const row = wanted.from.row - current.from.row
          if (column === 0 && row === 0) break
          const key = column !== 0 ? (column > 0 ? 'ArrowRight' : 'ArrowLeft') : (row > 0 ? 'ArrowDown' : 'ArrowUp')
          const count = Math.min(Math.abs(column !== 0 ? column : row), 25)
          for (let index = 0; index < count; index += 1) pressArrow(area, key, false)
          await settle(SHEET_STEP_DELAY)
        }
        const landed = selectedRange(host)
        if (landed !== undefined && (landed.from.column !== wanted.from.column || landed.from.row !== wanted.from.row)) {
          menus.notify(say('notice.outOfReach'), false)
          return
        }
        const width = wanted.to.column - wanted.from.column
        const height = wanted.to.row - wanted.from.row
        const extent = Math.min(Math.abs(width) + Math.abs(height), 400)
        for (let index = 0; index < extent; index += 25) {
          const batch = Math.min(25, extent - index)
          for (let step = 0; step < batch; step += 1) {
            const along = index + step < Math.abs(width)
            pressArrow(area, along ? (width > 0 ? 'ArrowRight' : 'ArrowLeft') : (height > 0 ? 'ArrowDown' : 'ArrowUp'), true)
          }
          await settle(SHEET_STEP_DELAY)
        }
      }

      const PDF_PAGE_TIMEOUT = 8000

      /** Bring the requested PDF page into view; the tab always opens on page 1. */
      function scrollToPdfPage(page) {
        const started = Date.now()
        const step = () => {
          const element = document.querySelector('[data-pdf-page="' + page + '"]')
          if (element !== null) {
            element.scrollIntoView({ block: 'start' })
            return
          }
          if (Date.now() - started >= PDF_PAGE_TIMEOUT) return
          window.setTimeout(step, 200)
        }
        step()
      }

      /** Session-scoped `dsh-resource://file` address for an absolute path. */
      function addressOf(sessionId, path) {
        const encode = (segment) => encodeURIComponent(segment).replace(/%3A/gi, ':')
        const normalized = path.replace(/\\/gu, '/')
        return FILE_ADDRESS_PREFIX + 'session/' + encode(sessionId) + '/' + normalized.split('/').map(encode).join('/')
      }

      /** What the reference points at right now: a file, a directory, or nothing. */
      async function classify(sessionId, path) {
        const files = ctx.remote === undefined ? undefined : ctx.remote.workspaceFiles
        if (files === undefined) return 'unknown'
        const controller = new AbortController()
        const stat = await files.stat(sessionId, path, controller.signal).catch(() => undefined)
        if (stat !== undefined && stat.ok === true) return 'file'
        const listing = await files.list(sessionId, path, controller.signal).catch(() => undefined)
        if (listing !== undefined && listing.ok === true) return 'directory'
        return 'missing'
      }

      /** A workspace path carrying the same file name, when the file moved. */
      async function findMoved(sessionId, path) {
        const files = ctx.remote === undefined ? undefined : ctx.remote.workspaceFiles
        if (files === undefined || typeof files.search !== 'function') return undefined
        const name = path.split(/[\\/]/u).pop()
        if (name === undefined || name === '') return undefined
        const controller = new AbortController()
        try {
          const answered = await files.search(
            sessionId,
            { query: name, excludedPaths: [], includeHidden: true, respectGitignore: false },
            controller.signal
          )
          if (answered.ok !== true) return undefined
          const match = answered.value.matches.find((item) => item.path.split('/').pop() === name)
          if (match === undefined) return undefined
          if (match.path.startsWith('/')) return match.path
          const cwd = sessionCwd(sessionId)
          const base = typeof cwd === 'string' ? cwd.replace(/[\\/]+$/u, '') : ''
          return base === '' ? match.path : base + '/' + match.path
        } catch {
          return undefined
        }
      }

      /** Open the preview, annotated with the line when the quote carried one. */
      function showReference(sessionId, reference) {
        const right = ctx.sidebarRight
        if (right === undefined) {
          menus.notify(say('notice.openFailed'), false)
          return
        }
        const options = reference.line === undefined ? {} : { params: { line: reference.line } }
        try {
          if (typeof right.openResourceIn === 'function') right.openResourceIn(sessionId, addressOf(sessionId, reference.path), options)
          else if (typeof right.openResource === 'function') right.openResource(addressOf(sessionId, reference.path), options)
        } catch (error) {
          console.error('[send-to-chat] opening the reference failed', error)
        }
        if (reference.page !== undefined) scrollToPdfPage(reference.page)
        if (reference.sheet !== undefined) selectInWorkbook(reference.sheet)
      }

      /** Open the files tree and walk down to the quoted folder. */
      function revealFolder(sessionId, path) {
        const right = ctx.sidebarRight
        if (right === undefined) {
          menus.notify(say('notice.openFailed'), false)
          return
        }
        const workspace = sessionCwd(sessionId)
        if (workspace !== undefined && !insideTree(workspace, path)) {
          menus.notify(say('notice.outsideWorkspace'), false)
          return
        }
        try {
          if (typeof right?.openTabIn === 'function') right.openTabIn(sessionId, 'files')
          else if (typeof right?.openTab === 'function') right.openTab('files')
        } catch (error) {
          console.error('[send-to-chat] opening the files tab failed', error)
        }
        const key = path.replace(/\\/gu, '/').replace(/\/+$/u, '')
        const normalize = (value) => String(value ?? '').replace(/\\/gu, '/').replace(/\/+$/u, '')
        const expanded = new Set()
        const deadline = Date.now() + 8000
        const step = () => {
          const rows = Array.from(document.querySelectorAll('[data-files-entry]'))
          const row = rows.find((item) => normalize(item.getAttribute('data-files-path')) === key)
          if (row !== undefined) {
            const button = row.querySelector('button') ?? row
            if (row.getAttribute('data-files-entry') === 'directory' && button !== null && button.getAttribute('aria-expanded') !== 'true') button.click()
            button.scrollIntoView({ block: 'center' })
            return
          }
          const ancestors = rows.filter((item) => {
            const value = normalize(item.getAttribute('data-files-path'))
            return value !== '' && key.startsWith(value + '/')
          })
          const deepest = ancestors[ancestors.length - 1]
          if (deepest !== undefined) {
            const value = normalize(deepest.getAttribute('data-files-path'))
            if (!expanded.has(value)) {
              expanded.add(value)
              const button = deepest.querySelector('button')
              if (button !== null) button.click()
            }
          }
          if (Date.now() >= deadline) return
          window.setTimeout(step, 250)
        }
        step()
      }

      async function openReference(sessionId, reference) {
        const kind = await classify(sessionId, reference.path)
        if (kind === 'directory') {
          revealFolder(sessionId, reference.path)
          return
        }
        if (kind === 'file' || kind === 'unknown') {
          showReference(sessionId, reference)
          return
        }
        const moved = await findMoved(sessionId, reference.path)
        if (moved !== undefined) {
          menus.notify(say('notice.moved', { path: displayPath(moved) }), false, {
            label: say('notice.openMoved'),
            run: () => openReference(sessionId, { ...reference, path: moved }),
            failureLabel: say('notice.notFound'),
          })
          return
        }
        menus.notify(say('notice.notFound'), false)
      }

      /** Selection inside a document preview body. */
      function previewSelection(node, body) {
        if (node.closest('button, a, input, textarea, select, [contenteditable="true"]') !== null) return undefined

        const selection = window.getSelection()
        if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined
        const range = selection.getRangeAt(0)
        if (!body.contains(range.commonAncestorContainer)) return undefined
        // Range text rather than Selection text: PDF.js owns the native selection and clears it.
        const text = range.toString().replace(/^[\r\n]+/u, '').replace(/[\s\r\n]+$/u, '')
        if (text.trim() === '') return undefined

        const file = parseFileAddress(
          body.closest('[data-textpreview-url]')?.getAttribute('data-textpreview-url') ?? ''
        )
        if (file === undefined) return undefined
        const sessionId =
          file.scope === 'session'
            ? file.sessionId
            : body.closest('[data-sidebar-right-session]')?.getAttribute('data-sidebar-right-session') ?? undefined
        if (typeof sessionId !== 'string' || sessionId === '') return undefined

        const absolute =
          file.scope === 'absolute'
            ? displayPath(file.path)
            : resolvePath(sessionId, file.path)
        if (absolute === '') return undefined

        const lines = lineRangeOf(body, range)
        return {
          sessionId,
          path: absolute,
          text,
          ...(lines === undefined
            ? { pages: pageRangeOf(body, range), pageLines: pageLinesOf(body, range) }
            : { lines }),
        }
      }

      /** A paged preview without a text selection: the clicked page is the locator. */
      function pageSelection(body, page, node) {
        const file = parseFileAddress(
          body.closest('[data-textpreview-url]')?.getAttribute('data-textpreview-url') ?? ''
        )
        if (file === undefined) return undefined
        const sessionId =
          file.scope === 'session'
            ? file.sessionId
            : body.closest('[data-sidebar-right-session]')?.getAttribute('data-sidebar-right-session') ?? undefined
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        const absolute =
          file.scope === 'absolute' ? displayPath(file.path) : resolvePath(sessionId, file.path)
        if (absolute === '') return undefined
        const number = Number(page.getAttribute('data-pdf-page'))
        if (!Number.isFinite(number)) return undefined
        let pageLines
        const rows = pdfRowSpans(page)
        if (rows !== undefined) {
          const hit = rows.find(
            (item) => item.span === node || item.span.contains(node) || node.contains(item.span)
          )
          if (hit !== undefined) pageLines = { page: number, start: hit.row, end: hit.row }
        }
        return {
          sessionId,
          path: absolute,
          pages: { start: number, end: number },
          pageLines,
          text: absolute,
          copyLabel: 'menu.copyPath',
        }
      }

      /** Right-click inside a canvas spreadsheet: path plus sheet and cell range. */
      function sheetSelection(sheet) {
        const frame = sheet.closest('[data-textpreview-url]')
        const file = parseFileAddress(frame?.getAttribute('data-textpreview-url') ?? '')
        if (file === undefined) return undefined
        const sessionId =
          file.scope === 'session'
            ? file.sessionId
            : sheet.closest('[data-sidebar-right-session]')?.getAttribute('data-sidebar-right-session') ?? undefined
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        const absolute =
          file.scope === 'absolute' ? displayPath(file.path) : resolvePath(sessionId, file.path)
        if (absolute === '') return undefined
        return { sessionId, path: absolute, where: sheetLocator(sheet), text: absolute, copyLabel: 'menu.copyPath' }
      }

      /** Selection inside a textarea: exact slice plus counted source lines. */
      function textareaSelection(textarea, path, sessionId) {
        const value = typeof textarea.value === 'string' ? textarea.value : ''
        const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : 0
        const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : 0
        if (end <= start) return undefined
        const raw = value.slice(start, end)
        const text = raw.replace(/^[\r\n]+/u, '').replace(/[\s\r\n]+$/u, '')
        if (text.trim() === '') return undefined
        return {
          sessionId,
          path,
          lines: { start: lineAt(value, start), end: lineAt(value, end) },
          text,
        }
      }

      /** 1-based line number of a character offset. */
      function lineAt(text, index) {
        let line = 1
        const limit = Math.min(index, text.length)
        for (let position = 0; position < limit; position += 1) {
          if (text.charCodeAt(position) === 10) line += 1
        }
        return line
      }

      /** 1-based row numbers touched by the range, when the preview exposes them. */
      function lineRangeOf(body, range) {
        let start
        let end
        const touch = (number) => {
          if (!Number.isFinite(number)) return
          start = start === undefined ? number : Math.min(start, number)
          end = end === undefined ? number : Math.max(end, number)
        }

        const rows = body.querySelectorAll('[data-textpreview-line]')
        if (rows.length > 0) {
          for (const row of rows) {
            if (!range.intersectsNode(row)) continue
            touch(Number(row.getAttribute('data-textpreview-line')))
          }
        } else {
          const content = body.querySelector('[data-code-block-content]') ?? body
          const lines = content.querySelectorAll('pre .line')
          lines.forEach((row, index) => {
            if (range.intersectsNode(row)) touch(index + 1)
          })
        }
        return start === undefined || end === undefined ? undefined : { start, end }
      }

      /** 1-based pages touched by the range, when the preview is paged (PDF). */
      function pageRangeOf(body, range) {
        let start
        let end
        const touch = (number) => {
          if (!Number.isFinite(number)) return
          start = start === undefined ? number : Math.min(start, number)
          end = end === undefined ? number : Math.max(end, number)
        }
        const pages = body.querySelectorAll('[data-pdf-page]')
        for (const page of pages) {
          if (!range.intersectsNode(page)) continue
          touch(Number(page.getAttribute('data-pdf-page')))
        }
        return start === undefined || end === undefined ? undefined : { start, end }
      }

      /** Text-layer spans of a PDF page, each tagged with its 1-based row. */
      function pdfRowSpans(page) {
        const layer = page.querySelector('[data-pdf-text]')
        if (layer === null) return undefined
        const spans = Array.from(layer.querySelectorAll('span'))
        if (spans.length === 0) return undefined
        const measured = spans.map((span) => {
          const top = Number.parseFloat(span.style.top ?? '')
          if (Number.isFinite(top)) return { span: span, top: top, percent: true }
          const rect = span.getBoundingClientRect()
          const pageRect = page.getBoundingClientRect()
          return { span: span, top: rect.top - pageRect.top, percent: false }
        })
        const percent = measured.every((item) => item.percent)
        const tolerance = percent ? 0.6 : 3
        const ordered = measured.slice().sort((left, right) => left.top - right.top)
        const tops = []
        for (const item of ordered) {
          const last = tops[tops.length - 1]
          if (last === undefined || item.top - last > tolerance) tops.push(item.top)
        }
        return ordered.map((item) => {
          let row = 1
          for (const top of tops) {
            if (top <= item.top + tolerance / 4) row += 1
          }
          return { span: item.span, row: row - 1 }
        })
      }

      /** Page plus 1-based row range, when the selection stays inside one PDF page. */
      function pageLinesOf(body, range) {
        const touched = Array.from(body.querySelectorAll('[data-pdf-page]')).filter((page) => range.intersectsNode(page))
        if (touched.length !== 1) return undefined
        const [page] = touched
        const rows = pdfRowSpans(page)
        if (rows === undefined) return undefined
        const numbers = rows.filter((item) => range.intersectsNode(item.span)).map((item) => item.row)
        if (numbers.length === 0) return undefined
        const number = Number(page.getAttribute('data-pdf-page'))
        if (!Number.isFinite(number)) return undefined
        return { page: number, start: Math.min(...numbers), end: Math.max(...numbers) }
      }

      /**
       * Active sheet and selected cell range of a canvas spreadsheet preview.
       * The canvas exposes no text, so the name box is the selection readout.
       */
      function sheetLocator(root) {
        const sheet = (root.querySelector('.luckysheet-sheets-item-active')?.textContent ?? '').trim()
        const range = (root.querySelector('.fortune-name-box')?.textContent ?? '').trim()
        const cell = sheet === '' ? range : range === '' ? sheet : sheet + '!' + range
        const where = cell.trim()
        return where === '' ? undefined : where
      }
    }

    function selectionMessage(payload, say) {
      if (payload.lines !== undefined) {
        return say('text.selection', { path: payload.path, range: formatRange(payload.lines) })
      }
      if (payload.pageLines !== undefined) {
        return say('text.pageLines', {
          path: payload.path,
          page: payload.pageLines.page,
          range: formatRange(payload.pageLines),
        })
      }
      if (payload.pages !== undefined) {
        return say('text.page', { path: payload.path, range: formatRange(payload.pages) })
      }
      if (typeof payload.where === "string" && payload.where !== "") {
        return say('text.sheet', { path: payload.path, where: payload.where })
      }
      return say('text.selectionNoRange', { path: payload.path })
    }

    return { inject: ['contextMenus', 'locale', 'remote', 'remote.workspaceFiles', 'sessions', 'sidebarRight', 'slots'], apply }
  },
})

