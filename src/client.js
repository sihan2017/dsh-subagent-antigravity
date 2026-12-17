(() => {
  window.__ModuleLoader__.load({
    id: 'dsh-subagent-antigravity',
    meta: () => ({}),
    factory: (require) => {
      const module = { exports: {} }
      const exports = module.exports
      Object.defineProperty(exports, '__esModule', { value: true })

      const React = require('react')
      const { createElement: h, useCallback, useEffect, useState, useSyncExternalStore } = React

      const ENTRY_ID = 'subagent-antigravity'
      const BUNDLE_KEY = 'dsh-subagent-antigravity'
      const CUSTOM_MODEL = '__custom__'

      const MODEL_PRESETS = [
        { value: '', labelZh: '跟随 Antigravity 原生默认', labelEn: 'Use Antigravity default' },
        { value: 'gemini-4-neon', labelZh: 'Gemini 4 Neon', labelEn: 'Gemini 4 Neon' },
        { value: 'gemini-4-carbon', labelZh: 'Gemini 4 Carbon', labelEn: 'Gemini 4 Carbon' },
        { value: 'gemini-4-hydrogen', labelZh: 'Gemini 4 Hydrogen', labelEn: 'Gemini 4 Hydrogen' },
        { value: 'gemini-pro-orchestrator-neon', labelZh: 'Orchestrator (Neon)', labelEn: 'Orchestrator (Neon)' },
        { value: 'gemini-pro-orchestrator', labelZh: 'Orchestrator (Carbon)', labelEn: 'Orchestrator (Carbon)' },
        { value: 'gemini-pro-orchestrator-argon', labelZh: 'Orchestrator (Argon)', labelEn: 'Orchestrator (Argon)' },
        { value: 'claude-opus-5-5', labelZh: 'Claude Opus 5.5', labelEn: 'Claude Opus 5.5' },
        { value: 'claude-sonnet-5-5', labelZh: 'Claude Sonnet 5.5', labelEn: 'Claude Sonnet 5.5' },
      ]

      const THOUGHT_OPTIONS = [
        { value: '', labelZh: '跟随模型默认', labelEn: 'Use model default' },
        { value: 'low', labelZh: 'Low（低）', labelEn: 'Low' },
        { value: 'medium', labelZh: 'Medium（中）', labelEn: 'Medium' },
        { value: 'high', labelZh: 'High（高）', labelEn: 'High' },
        { value: 'xhigh', labelZh: 'Extra（极高）', labelEn: 'Extra (xhigh)' },
      ]

      const MODE_OPTIONS = [
        { value: '', labelZh: '跟随原生默认', labelEn: 'Use native default' },
        { value: 'default', labelZh: 'Default（按设置确认）', labelEn: 'Default' },
        { value: 'accept-edits', labelZh: 'Accept edits（自动允许文件编辑）', labelEn: 'Accept edits' },
        { value: 'auto', labelZh: 'Auto（自动批准安全操作）', labelEn: 'Auto' },
        { value: 'plan', labelZh: 'Plan（先规划后执行）', labelEn: 'Plan' },
      ]

      const PERMISSION_OPTIONS = [
        { value: 'reject', labelZh: 'reject — 拒绝所有未授权请求（最安全）', labelEn: 'reject — Deny interactive permission prompts (safest)' },
        { value: 'allow', labelZh: 'allow — 自动允许一次性/永久授权请求', labelEn: 'allow — Auto-approve allow_once / allow_always requests' },
        { value: 'sandbox', labelZh: 'sandbox — 启用终端沙箱（--sandbox）', labelEn: 'sandbox — Enable OS terminal sandbox (--sandbox)' },
        { value: 'dangerously-skip-permissions', labelZh: 'dangerously-skip-permissions — 跳过全部权限检查', labelEn: 'dangerously-skip-permissions — Bypass all permission checks' },
      ]

      function isZhLocale() {
        const lang = typeof document !== 'undefined'
          ? (document.documentElement.lang || navigator.language || '')
          : ''
        return lang.toLowerCase().startsWith('zh')
      }

      function normalizeDraft(value) {
        const source = value && typeof value === 'object' ? value : {}
        return {
          model: typeof source.model === 'string' ? source.model : '',
          thoughtLevel: typeof source.thoughtLevel === 'string' ? source.thoughtLevel : '',
          mode: typeof source.mode === 'string' ? source.mode : '',
          permissionMode: typeof source.permissionMode === 'string' && source.permissionMode.length > 0
            ? source.permissionMode
            : 'reject',
          executablePath: typeof source.executablePath === 'string' ? source.executablePath : '',
        }
      }

      function isPresetModel(model) {
        return MODEL_PRESETS.some((item) => item.value === model)
      }

      exports.name = 'subagent-antigravity-client'
      exports.inject = ['slots', 'configForms']

      exports.apply = function apply(ctx) {
        const form = ctx.configForms.get(ENTRY_ID)

        function AntigravityConfigPanel(props) {
          const zh = isZhLocale()
          const t = (zhText, enText) => (zh ? zhText : enText)

          const subscribe = useCallback((listener) => form.subscribe(listener), [])
          const getSnapshot = useCallback(() => form.getSnapshot(), [])
          const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

          const serverDraft = normalizeDraft(snapshot.value)
          const [draft, setDraft] = useState(serverDraft)
          const [customModelMode, setCustomModelMode] = useState(
            serverDraft.model.length > 0 && !isPresetModel(serverDraft.model),
          )
          const [dirty, setDirty] = useState(false)
          const [saving, setSaving] = useState(false)
          const [notice, setNotice] = useState(null)

          const serverKey = JSON.stringify(serverDraft) + ':' + String(snapshot.revision ?? '')
          useEffect(() => {
            if (!dirty) {
              const next = normalizeDraft(snapshot.value)
              setDraft(next)
              setCustomModelMode(next.model.length > 0 && !isPresetModel(next.model))
            }
          }, [serverKey, dirty])

          if (props && props.view === 'summary') {
            return t(
              '配置 Antigravity 默认模型、思考强度与权限模式。',
              'Configure Antigravity default model, thinking level, and permission mode.',
            )
          }

          const writable = snapshot.writable === true && !saving
          const updateField = (field, value) => {
            setDirty(true)
            setNotice(null)
            setDraft((prev) => ({ ...prev, [field]: value }))
          }

          const handleReset = () => {
            const next = normalizeDraft(snapshot.value)
            setDraft(next)
            setCustomModelMode(next.model.length > 0 && !isPresetModel(next.model))
            setDirty(false)
            setNotice(null)
          }

          const handleSave = async (event) => {
            event.preventDefault()
            if (!writable) return
            setSaving(true)
            setNotice(null)
            try {
              const ops = []
              const optionalFields = [
                ['model', draft.model.trim()],
                ['thoughtLevel', draft.thoughtLevel.trim()],
                ['mode', draft.mode.trim()],
                ['executablePath', draft.executablePath.trim()],
              ]
              for (const [key, val] of optionalFields) {
                if (val.length > 0) {
                  ops.push({ op: 'set', path: [key], value: val })
                } else {
                  ops.push({ op: 'unset', path: [key] })
                }
              }
              ops.push({
                op: 'set',
                path: ['permissionMode'],
                value: draft.permissionMode || 'reject',
              })

              const ok = await form.mutate(ops, snapshot.revision)
              if (ok) {
                setDirty(false)
                setNotice({
                  kind: 'success',
                  text: t('配置已保存，下次委派立即生效。', 'Saved. Takes effect on the next delegation.'),
                })
              } else {
                setNotice({
                  kind: 'error',
                  text: t('保存失败：请检查输入值或刷新后重试。', 'Save failed: verify field values or retry.'),
                })
              }
            } catch (err) {
              setNotice({
                kind: 'error',
                text: t('保存失败：', 'Save failed: ') + (err && err.message ? err.message : String(err)),
              })
            } finally {
              setSaving(false)
            }
          }

          const cardStyle = {
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            padding: '16px',
            borderRadius: '10px',
            border: '1px solid var(--dsw-alias-settings-card-stroke, rgba(128, 128, 128, 0.25))',
            background: 'var(--dsw-alias-settings-card-fill, rgba(128, 128, 128, 0.06))',
          }
          const headerStyle = {
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }
          const titleStyle = {
            margin: 0,
            fontSize: '14px',
            fontWeight: 600,
          }
          const subtitleStyle = {
            margin: 0,
            fontSize: '12px',
            opacity: 0.72,
          }
          const fieldStyle = {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }
          const labelStyle = {
            fontSize: '13px',
            fontWeight: 500,
          }
          const hintStyle = {
            fontSize: '11.5px',
            opacity: 0.68,
            margin: 0,
          }
          const inputStyle = {
            width: '100%',
            boxSizing: 'border-box',
            padding: '7px 10px',
            fontSize: '13px',
            borderRadius: '7px',
            border: '1px solid var(--dsw-alias-settings-card-stroke, rgba(128, 128, 128, 0.35))',
            background: 'var(--dsw-alias-input-fill, transparent)',
            color: 'inherit',
          }
          const actionsStyle = {
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            paddingTop: '4px',
          }
          const primaryBtnStyle = {
            padding: '6px 14px',
            fontSize: '13px',
            fontWeight: 500,
            borderRadius: '7px',
            border: 'none',
            cursor: writable && dirty ? 'pointer' : 'not-allowed',
            opacity: writable && dirty ? 1 : 0.5,
            background: 'var(--dsw-alias-accent, #2563eb)',
            color: '#ffffff',
          }
          const secondaryBtnStyle = {
            padding: '6px 12px',
            fontSize: '13px',
            borderRadius: '7px',
            border: '1px solid var(--dsw-alias-settings-card-stroke, rgba(128, 128, 128, 0.35))',
            background: 'transparent',
            color: 'inherit',
            cursor: dirty && !saving ? 'pointer' : 'not-allowed',
            opacity: dirty && !saving ? 1 : 0.5,
          }

          const selectModelValue = customModelMode ? CUSTOM_MODEL : draft.model

          return h(
            'form',
            { onSubmit: handleSave, style: cardStyle },
            h(
              'div',
              { style: headerStyle },
              h('h3', { style: titleStyle }, t('运行与模型配置', 'Model & Runtime Settings')),
              h(
                'p',
                { style: subtitleStyle },
                t(
                  '为 subagent_antigravity 指定默认模型、思考强度与无人值守权限策略；留空则沿用本机 agy 原生默认配置。',
                  'Configure default model, thinking level, and unattended permissions for subagent_antigravity. Leave blank to inherit native agy defaults.',
                ),
              ),
            ),

            h(
              'div',
              { style: fieldStyle },
              h('label', { htmlFor: 'agy-model-select', style: labelStyle }, t('默认模型（Model）', 'Default Model')),
              h(
                'select',
                {
                  id: 'agy-model-select',
                  value: selectModelValue,
                  disabled: !writable,
                  style: inputStyle,
                  onChange: (e) => {
                    const val = e.target.value
                    if (val === CUSTOM_MODEL) {
                      setCustomModelMode(true)
                      setDirty(true)
                      setNotice(null)
                    } else {
                      setCustomModelMode(false)
                      updateField('model', val)
                    }
                  },
                },
                MODEL_PRESETS.map((opt) =>
                  h('option', { key: opt.value || 'default', value: opt.value }, zh ? opt.labelZh : opt.labelEn),
                ),
                h('option', { key: CUSTOM_MODEL, value: CUSTOM_MODEL }, t('自定义模型 ID…', 'Custom model ID…')),
              ),
              customModelMode
                ? h('input', {
                    id: 'agy-model-custom',
                    type: 'text',
                    value: draft.model,
                    disabled: !writable,
                    placeholder: 'e.g. gemini-4-neon',
                    style: inputStyle,
                    onChange: (e) => updateField('model', e.target.value),
                  })
                : null,
              h(
                'p',
                { style: hintStyle },
                t('对应 ACP 的 model 选项，可通过终端执行 agy models 查看完整可用 ID。', 'Maps to the ACP model option. Run `agy models` to inspect all available IDs.'),
              ),
            ),

            h(
              'div',
              { style: fieldStyle },
              h('label', { htmlFor: 'agy-thought-select', style: labelStyle }, t('思考强度（Thinking Level）', 'Thinking Level')),
              h(
                'select',
                {
                  id: 'agy-thought-select',
                  value: draft.thoughtLevel,
                  disabled: !writable,
                  style: inputStyle,
                  onChange: (e) => updateField('thoughtLevel', e.target.value),
                },
                THOUGHT_OPTIONS.map((opt) =>
                  h('option', { key: opt.value || 'default', value: opt.value }, zh ? opt.labelZh : opt.labelEn),
                ),
              ),
            ),

            h(
              'div',
              { style: fieldStyle },
              h('label', { htmlFor: 'agy-mode-select', style: labelStyle }, t('ACP 会话模式（Mode）', 'ACP Session Mode')),
              h(
                'select',
                {
                  id: 'agy-mode-select',
                  value: draft.mode,
                  disabled: !writable,
                  style: inputStyle,
                  onChange: (e) => updateField('mode', e.target.value),
                },
                MODE_OPTIONS.map((opt) =>
                  h('option', { key: opt.value || 'default', value: opt.value }, zh ? opt.labelZh : opt.labelEn),
                ),
              ),
            ),

            h(
              'div',
              { style: fieldStyle },
              h('label', { htmlFor: 'agy-perm-select', style: labelStyle }, t('无人值守权限模式（Permission Mode）', 'Unattended Permission Mode')),
              h(
                'select',
                {
                  id: 'agy-perm-select',
                  value: draft.permissionMode,
                  disabled: !writable,
                  style: inputStyle,
                  onChange: (e) => updateField('permissionMode', e.target.value),
                },
                PERMISSION_OPTIONS.map((opt) =>
                  h('option', { key: opt.value, value: opt.value }, zh ? opt.labelZh : opt.labelEn),
                ),
              ),
            ),

            h(
              'div',
              { style: fieldStyle },
              h('label', { htmlFor: 'agy-exec-input', style: labelStyle }, t('agy 可执行文件路径（可选）', 'agy Executable Path (Optional)')),
              h('input', {
                id: 'agy-exec-input',
                type: 'text',
                value: draft.executablePath,
                disabled: !writable,
                placeholder: t('留空自动从 PATH 或 ~/.local/bin/agy 查找', 'Leave empty to auto-detect from PATH or ~/.local/bin/agy'),
                style: inputStyle,
                onChange: (e) => updateField('executablePath', e.target.value),
              }),
            ),

            h(
              'div',
              { style: actionsStyle },
              h(
                'button',
                { type: 'submit', disabled: !writable || !dirty, style: primaryBtnStyle },
                saving ? t('保存中…', 'Saving…') : t('保存配置', 'Save'),
              ),
              h(
                'button',
                { type: 'button', disabled: !dirty || saving, onClick: handleReset, style: secondaryBtnStyle },
                t('重置更改', 'Discard'),
              ),
              snapshot.status === 'loading'
                ? h('span', { style: subtitleStyle }, t('正在读取配置…', 'Loading…'))
                : null,
              snapshot.status === 'ready' && snapshot.writable !== true
                ? h('span', { style: subtitleStyle }, t('当前配置不可写（只读）', 'Configuration is read-only'))
                : null,
              notice
                ? h(
                    'span',
                    {
                      role: 'status',
                      style: {
                        fontSize: '12.5px',
                        color: notice.kind === 'error' ? '#ef4444' : '#10b981',
                      },
                    },
                    notice.text,
                  )
                : null,
            ),
          )
        }

        ctx.effect(() =>
          ctx.configForms.whileServed([ENTRY_ID], () =>
            ctx.slots.inject('plugins.bundle.config', () =>
              ctx.slots.register(
                { name: 'plugins.bundle.config', key: BUNDLE_KEY },
                AntigravityConfigPanel,
              ),
            ),
          ),
        )
      }

      return module.exports
    },
  })
})()
