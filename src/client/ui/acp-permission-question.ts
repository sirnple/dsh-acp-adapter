/** Fixed-choice composer for ACP permission questions carried by DSH. */
import { createElement as h, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Button,
  DisclosureRow,
  IconInfoOutlineMedium,
  MarkdownText,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale, PropsRuntime, PropsStore, RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AcpPermissionPendingQuestion } from './permission-question-carrier.ts'
import { questionTextIn, type AcpQuestionItem, type AcpQuestionLanguage } from '../../contract/permission-question.ts'
import { parseAcpApprovalView, type AcpApprovalDetailModel, type AcpApprovalWarning } from './acp-approval-view.ts'
import { acpApprovalDetailStore } from './acp-approval-detail-store.ts'
import css from './AcpPermissionQuestion.module.css'

export interface NativeApprovalCardProps {
  readonly requestKey: string
  readonly title: string
  readonly description?: string
  readonly warning?: AcpApprovalWarning
  readonly callId?: string
  readonly allowLabel?: string
  readonly canAnswer: () => boolean
  readonly onAllow: () => Promise<void>
  readonly onReject: () => Promise<void>
  readonly remember?: {
    readonly onAllow: () => Promise<void>
    readonly onReject: () => Promise<void>
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    'conversation.approval.card': { scope: 'session'; props: NativeApprovalCardProps }
  }
}

interface PermissionQuestionDraft {
  selectedByQuestion: Record<string, string | undefined>
}

interface PermissionQuestionState {
  byRequest: Record<string, PermissionQuestionDraft>
}

type PermissionQuestionActions = {
  select: (draft: PermissionQuestionState, questionId: string, label: string) => void
  clear: (draft: PermissionQuestionState, questionId: string) => void
}

const MAX_PERMISSION_DRAFTS = 128

/** Session-scoped choices keyed by the Host request ID, which survives client reconnects. */
export function createAcpPermissionQuestionStore(): EngineStoreHandle<
  PermissionQuestionState,
  PermissionQuestionActions
> {
  return defineStore({
    init: (): PermissionQuestionState => ({ byRequest: {} }),
    persist: 'dsh.acp-permission.questions.v1',
    actions: {
      select: (draft, questionId, label) => {
        // Native unnamed card keys change on reload. Drop those legacy entries;
        // retain bounded drafts for requests whose closure the client missed.
        const recent = Object.entries(draft.byRequest)
          .filter(([key]) => key.startsWith('acp-permission:') && key !== questionId)
          .slice(-(MAX_PERMISSION_DRAFTS - 1))
        draft.byRequest = Object.fromEntries([...recent, [questionId, { selectedByQuestion: { [questionId]: label } }]])
      },
      clear: (draft, questionId) => {
        delete draft.byRequest[questionId]
      },
    },
  })
}

type Props = PropsRuntime<'conversation.composer'> &
  PropsStore<ReturnType<typeof createAcpPermissionQuestionStore>> &
  PropsLocale<'acpActivity'> & {
    matched: AcpPermissionPendingQuestion
    language: AcpQuestionLanguage
    renderFactorySlot?: RenderFactorySlot | undefined
  }

function answerable(pending: AcpPermissionPendingQuestion): boolean {
  const snapshot = pending.snapshot()
  return snapshot.channel !== 'none' && !snapshot.closed && pending.review === undefined
}

/** Project a valid ACP approval spec onto the native approval card contract. */
export function resolveNativeApprovalCard(
  question: AcpQuestionItem,
  language: AcpQuestionLanguage,
):
  | {
      readonly title: string
      readonly description: string | undefined
      readonly warning?: AcpApprovalWarning
      readonly detail?: AcpApprovalDetailModel
      readonly allow: string
      readonly reject: string | undefined
      readonly remember: { readonly allow: string; readonly reject?: string } | undefined
    }
  | undefined {
  const spec = question.acpApprovalCard
  if (!spec) return undefined
  const labels = new Set((question.options ?? []).map((option) => option.label))
  const submitted = [spec.allow, spec.reject, spec.remember?.allow, spec.remember?.reject].filter(
    (label): label is string => label !== undefined,
  )
  if (submitted.some((label) => !labels.has(label))) return undefined
  const display = questionTextIn(question, language)
  const header = display.header?.trim()
  const view = parseAcpApprovalView(display.question, {
    language,
    ...(header === undefined || header === '' ? {} : { header }),
    ...(spec.rememberNote?.[language] === undefined ? {} : { rememberNote: spec.rememberNote[language] }),
  })
  const title =
    view !== undefined
      ? view.title
      : header !== undefined && header !== '' && header !== 'Permission request' && header !== '授权请求'
        ? `${header} · ${display.question}`
        : display.question
  return {
    title,
    description: view !== undefined ? view.description : spec.rememberNote?.[language],
    ...(view?.warning === undefined ? {} : { warning: view.warning }),
    ...(view === undefined ? {} : { detail: view.detail }),
    allow: spec.allow,
    reject: spec.reject,
    remember: spec.remember,
  }
}

/** An explicit, fixed-option answer surface; no free-text or implicit choice. */
export function AcpPermissionQuestion(props: Props) {
  const question = props.matched.questions[0]!
  const fallback = h('div', { className: css.frame }, h(PermissionQuestionSurface, { ...props, key: question.id }))
  const approvalCard = resolveNativeApprovalCard(question, props.language)
  const detail = approvalCard?.detail
  const renderFactorySlot = typeof props.renderFactorySlot === 'function' ? props.renderFactorySlot : undefined
  const hasNativeFactory = renderFactorySlot !== undefined
  const detailKey = detail === undefined || !hasNativeFactory ? undefined : question.id
  // Cleanup runs only when the detail key changes or the question unmounts.
  useEffect(() => {
    if (detailKey === undefined) return
    return () => {
      acpApprovalDetailStore.delete(detailKey)
    }
  }, [detailKey])
  // Commit after render: unchanged structure is a no-op; changed content that
  // the silent render write already staged emits exactly one notification.
  useEffect(() => {
    if (detailKey === undefined || detail === undefined) return
    acpApprovalDetailStore.set(detailKey, detail)
    acpApprovalDetailStore.commit(detailKey)
  }, [detailKey, detail])
  if (approvalCard !== undefined && hasNativeFactory) {
    // The native card renders conversation.approval.detail during this same
    // render pass, so make its structured payload available synchronously.
    if (detailKey !== undefined && detail !== undefined) acpApprovalDetailStore.set(detailKey, detail, { silent: true })
    const submitLabel = (label: string) =>
      props.matched.answer({ answers: [{ id: question.id, selected: [label] }] }).then(() => {
        props.actions.clear(question.id)
      })
    const dismiss = () =>
      props.matched.dismiss().then(() => {
        props.actions.clear(question.id)
      })
    return renderFactorySlot(
      'conversation.approval.card',
      {
        requestKey: question.id,
        title: approvalCard.title,
        ...(approvalCard.description === undefined ? {} : { description: approvalCard.description }),
        ...(approvalCard.warning === undefined ? {} : { warning: approvalCard.warning }),
        ...(approvalCard.detail === undefined ? {} : { callId: question.id }),
        canAnswer: () => answerable(props.matched),
        onAllow: () => submitLabel(approvalCard.allow),
        onReject: () => (approvalCard.reject === undefined ? dismiss() : submitLabel(approvalCard.reject)),
        ...(approvalCard.remember === undefined
          ? {}
          : {
              remember: {
                onAllow: () => submitLabel(approvalCard.remember!.allow),
                onReject: () =>
                  approvalCard.remember!.reject === undefined ? dismiss() : submitLabel(approvalCard.remember!.reject),
              },
            }),
      },
      { fallback },
    )
  }
  // A native slot may present a different request; temporary UI state belongs
  // to the Host question, just like its persisted selection.
  return fallback
}

function PermissionQuestionSurface(props: Props) {
  const pending = props.matched
  const question = pending.questions[0]!
  const display = questionTextIn(question, props.language)
  const snapshot = useSyncExternalStore(pending.subscribe, pending.snapshot, pending.snapshot)
  const draft = props.useStore((state) => state.byRequest[question.id])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const canAnswer = snapshot.channel !== 'none' && !snapshot.closed && pending.review === undefined
  const selected = draft?.selectedByQuestion ?? {}
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  // Older in-flight questions carry the operation only in detail. Keep that
  // content open; current producers put targets and approval scope in the question.
  const [detailsOpen, setDetailsOpen] = useState(question.header === undefined)
  const options = (question.options ?? []).map((option, index) => ({
    label: option.label,
    display: display.options?.[index]?.label ?? option.label,
    scope: question.acpScopes?.[index],
  }))
  const ongoing = (scope?: string) => scope === 'allow_always' || scope === 'reject_always' || scope === 'allow_session'
  options.sort((a, b) => Number(ongoing(a.scope)) - Number(ongoing(b.scope)))
  const selectedIndex = options.findIndex((option) => selected[question.id] === option.label)
  const scope = options[selectedIndex]?.scope
  const confirmation =
    scope === 'allow_session'
      ? 'acpConfirmSession'
      : scope === 'allow_always'
        ? 'acpConfirmAllow'
        : scope === 'reject_always'
          ? 'acpConfirmReject'
          : 'acpQuestionSubmit'
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex >= 0 ? selectedIndex : 0)
  const complete = pending.questions.every(
    (question) => question.options?.some((option) => option.label === selected[question.id]) === true,
  )

  useEffect(() => {
    if (snapshot.closed) {
      props.actions.clear(question.id)
      setBusy(false)
    }
  }, [question.id, props.actions, snapshot.closed])

  const submit = async (): Promise<void> => {
    if (busy || !complete || !answerable(pending)) return
    const answers: Parameters<AcpPermissionPendingQuestion['answer']>[0]['answers'] = pending.questions.map(
      (question) => ({
        id: question.id,
        selected: [selected[question.id] as string],
      }),
    )
    setBusy(true)
    setFailed(false)
    try {
      await pending.answer({ answers })
      props.actions.clear(question.id)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const cancel = async (): Promise<void> => {
    if (busy || !answerable(pending)) return
    setBusy(true)
    setFailed(false)
    try {
      await pending.dismiss()
      props.actions.clear(question.id)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const moveFocus = (index: number, event: { preventDefault(): void }) => {
    if (!canAnswer || busy || options.length === 0) return
    event.preventDefault()
    const next = (index + options.length) % options.length
    const option = options[next]!
    setFocusedIndex(next)
    props.actions.select(question.id, option.label)
    setFailed(false)
    optionRefs.current[next]?.focus()
  }

  const onOptionKeyDown = (index: number, event: { key: string; preventDefault(): void }) => {
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        moveFocus(index + 1, event)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        moveFocus(index - 1, event)
        break
      case 'Home':
        moveFocus(0, event)
        break
      case 'End':
        moveFocus(options.length - 1, event)
        break
    }
  }

  return h(
    'section',
    {
      className: css.card,
      'aria-label': display.header ?? display.question,
      'data-question-key': pending.key,
    },
    h(
      'div',
      {
        className: css.header,
        role: 'region',
        'aria-label': props.t('acpQuestionScope'),
        tabIndex: 0,
        'data-question-scope': '',
      },
      display.header === undefined
        ? null
        : h('h2', { className: css.source, 'data-question-source': '' }, display.header),
      h('div', { className: css.heading, 'data-question-operation': '' }, display.question),
    ),
    h(
      'div',
      { className: css.content, 'data-question-scroll': '' },
      ...pending.questions.map((question) =>
        h(
          'div',
          { className: css.question, key: question.id },
          display.detail
            ? h(
                DisclosureRow,
                {
                  className: css.detail,
                  icon: h(IconInfoOutlineMedium),
                  title: props.t('acpQuestionDetails'),
                  open: detailsOpen,
                  expandable: true,
                  expandOnRowClick: true,
                  onToggle: () => setDetailsOpen((open) => !open),
                },
                h(
                  'div',
                  { 'data-question-detail': '' },
                  h(MarkdownText, {
                    text: display.detail,
                    variant: 'compact',
                    labels: {
                      code: {
                        copyLabel: props.t('acpQuestionCopy'),
                        copiedLabel: props.t('acpQuestionCopied'),
                      },
                      footnotes: props.t('acpQuestionFootnotes'),
                    },
                  }),
                ),
              )
            : null,
          h(
            'div',
            { className: css.options, role: 'radiogroup', 'aria-label': props.t('acpQuestionChoices') },
            ...options.map((option, optionIndex) => {
              const label = option.display
              const checked = selected[question.id] === option.label
              return h(
                'button',
                {
                  key: `${option.label}:${optionIndex}`,
                  type: 'button',
                  className: css.option,
                  role: 'radio',
                  'aria-checked': checked,
                  'aria-label': label,
                  tabIndex: optionIndex === focusedIndex ? 0 : -1,
                  ref: (element: HTMLButtonElement | null) => {
                    optionRefs.current[optionIndex] = element
                  },
                  disabled: !canAnswer || busy,
                  onClick: () => {
                    setFocusedIndex(optionIndex)
                    props.actions.select(question.id, option.label)
                    setFailed(false)
                  },
                  onFocus: () => setFocusedIndex(optionIndex),
                  onKeyDown: (event: { key: string; preventDefault(): void }) => onOptionKeyDown(optionIndex, event),
                },
                h('span', { className: css.number, 'aria-hidden': true }, String(optionIndex + 1)),
                h('span', { className: css.optionLabel }, label),
              )
            }),
          ),
        ),
      ),
    ),
    h(
      'footer',
      { className: css.footer },
      h(
        'p',
        { className: css.status, role: 'status' },
        failed ? props.t('acpQuestionFailed') : canAnswer ? '' : props.t('acpQuestionUnavailable'),
      ),
      h(
        'div',
        { className: css.actions },
        h(
          Button,
          {
            variant: 'ghost',
            title: props.t('acpQuestionCancelHint'),
            disabled: !canAnswer || busy,
            onClick: () => void cancel(),
          },
          props.t('acpQuestionCancel'),
        ),
        h(
          Button,
          {
            variant: 'primary',
            disabled: !canAnswer || busy || !complete,
            onClick: () => void submit(),
          },
          busy ? props.t('acpQuestionSubmitting') : props.t(confirmation),
        ),
      ),
    ),
  )
}
