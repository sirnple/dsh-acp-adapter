import { createElement as h, useEffect, useSyncExternalStore } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { PropsRuntime, RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AcpQuestionLanguage } from '../../contract/permission-question.ts'
import {
  parseAcpApprovalView,
  type AcpApprovalField,
  type AcpApprovalView,
  type AcpApprovalDetailModel,
} from './acp-approval-view.ts'
import css from './AcpApprovalDetail.module.css'
import { composeStockSlot, type EntryProps } from './native-tool-renderer.ts'
import { acpApprovalDetailStore } from './acp-approval-detail-store.ts'

export {
  MAX_ACP_APPROVAL_DETAILS,
  acpApprovalDetailStore,
  createAcpApprovalDetailStore,
  sameAcpApprovalDetail,
  type AcpApprovalDetailStore,
  type AcpApprovalDetailStoreOptions,
} from './acp-approval-detail-store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Optional structured detail for the approval currently rendered natively. */
    'conversation.approval.detail': {
      kind: 'single'
      scope: 'session'
      owner: { readonly callId: ToolCallId }
    }
  }
}

/** Client-visible shape of one localized approval request handled here. */
export interface AcpStructuredPendingApproval {
  readonly kind: 'approval'
  readonly key: string
  readonly toolName: string
  readonly callId?: unknown
  readonly reason?: string
  readonly displayReason: { readonly en: string; readonly zh: string; readonly [locale: string]: string }
  readonly answerable: boolean
  answer(outcome: 'allowed-once' | 'rejected'): Promise<void>
}

/** Structured command and fields shown inside the native approval card. */
export function AcpApprovalDetail(props: { readonly detail: AcpApprovalDetailModel }): ReactNode {
  const { detail } = props
  if (detail.command === undefined && detail.fields.length === 0) return null
  return h(
    'div',
    { className: css.root, 'data-acp-approval-detail': '' },
    detail.command === undefined
      ? null
      : h('pre', { className: css.command, 'data-acp-approval-command': '' }, detail.command),
    detail.fields.length === 0
      ? null
      : h(
          'dl',
          { className: css.fields },
          detail.fields.map((field: AcpApprovalField, index: number) => {
            const valueClass = [
              css.fieldValue,
              field.code ? css.fieldValueCode : undefined,
              field.tone === 'warning' ? css.fieldValueWarning : undefined,
            ]
              .filter(Boolean)
              .join(' ')
            return h(
              'div',
              {
                key: `${String(index)}:${field.label}`,
                className: css.field,
                'data-acp-approval-field': field.label,
              },
              h('dt', { className: css.fieldLabel }, field.label),
              h('dd', { className: valueClass }, field.value),
            )
          }),
        ),
  )
}

/** Wrap the stock ApprovalCommand; unknown detail keys keep the native render. */
export function AcpApprovalDetailSlot(props: {
  readonly Native: ComponentType<EntryProps>
  readonly nativeProps: EntryProps
}): ReactNode {
  const callId = typeof props.nativeProps.callId === 'string' ? props.nativeProps.callId : undefined
  const detail = useSyncExternalStore(
    acpApprovalDetailStore.subscribe,
    () => acpApprovalDetailStore.get(callId),
    () => undefined,
  )
  if (detail === undefined) return h(props.Native, props.nativeProps)
  return h(AcpApprovalDetail, { detail })
}

/** Install the structured detail over DSH's stock ApprovalCommand. */
export function installAcpApprovalDetailSlot(ctx: Context): void {
  composeStockSlot(
    ctx,
    'conversation.approval.detail',
    '@deepseek-ai/dsh-client-ui-chat',
    {},
    'acp-approval-detail',
    (Native, nativeProps) => h(AcpApprovalDetailSlot, { Native, nativeProps }),
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Match only bilingual approval requests whose generic facts parse as structure. */
export function isStructuredAcpPendingApproval(pending: unknown): pending is AcpStructuredPendingApproval {
  if (!isRecord(pending) || pending.kind !== 'approval') return false
  if (typeof pending.key !== 'string' || pending.key.length === 0) return false
  if (typeof pending.toolName !== 'string') return false
  if (typeof pending.answer !== 'function' || typeof pending.answerable !== 'boolean') return false
  const display = pending.displayReason
  if (!isRecord(display) || typeof display.en !== 'string' || typeof display.zh !== 'string') return false
  return (
    parseAcpApprovalView(display.en, { language: 'en', toolName: pending.toolName }) !== undefined ||
    parseAcpApprovalView(display.zh, { language: 'zh', toolName: pending.toolName }) !== undefined
  )
}

export type AcpBinaryApprovalProps = PropsRuntime<'conversation.composer'> & {
  readonly matched: AcpStructuredPendingApproval
  readonly language?: AcpQuestionLanguage
  readonly renderFactorySlot?: RenderFactorySlot
}

function viewFor(approval: AcpStructuredPendingApproval, language: AcpQuestionLanguage): AcpApprovalView | undefined {
  const primary = approval.displayReason[language]
  const parsed = parseAcpApprovalView(primary, { language, toolName: approval.toolName })
  if (parsed !== undefined) return parsed
  const alternate: AcpQuestionLanguage = language === 'zh' ? 'en' : 'zh'
  return parseAcpApprovalView(approval.displayReason[alternate] ?? '', {
    language: alternate,
    toolName: approval.toolName,
  })
}

/** Native approval card takeover for one structured ACP binary request. */
export function AcpBinaryApprovalCard(props: AcpBinaryApprovalProps): ReactNode {
  const approval = props.matched
  const language = props.language ?? 'en'
  const detailKey = typeof approval.callId === 'string' && approval.callId.length > 0 ? approval.callId : approval.key
  const view = viewFor(approval, language)
  const detail = view?.detail
  // Cleanup runs only when the detail key changes or the card unmounts.
  useEffect(() => {
    return () => {
      acpApprovalDetailStore.delete(detailKey)
    }
  }, [detailKey])
  // Commit after render: an unchanged structure is a no-op; changed content
  // that the silent render write already staged emits exactly one notification.
  useEffect(() => {
    if (detail === undefined) return
    acpApprovalDetailStore.set(detailKey, detail)
    acpApprovalDetailStore.commit(detailKey)
  }, [detailKey, detail])
  if (view === undefined || typeof props.renderFactorySlot !== 'function') return null
  // Write before renderFactorySlot so the native card's first paint resolves
  // conversation.approval.detail from this store with no empty frame and no
  // subscriber callbacks during render.
  acpApprovalDetailStore.set(detailKey, view.detail, { silent: true })
  return props.renderFactorySlot('conversation.approval.card', {
    requestKey: approval.key,
    title: view.title,
    ...(view.description === undefined ? {} : { description: view.description }),
    ...(view.warning === undefined ? {} : { warning: view.warning }),
    callId: detailKey,
    canAnswer: () => approval.answerable,
    onAllow: () => approval.answer('allowed-once'),
    onReject: () => approval.answer('rejected'),
  })
}

/** Bind the composer-level takeover to a lazily resolved UI language. */
export function createAcpBinaryApprovalRenderer(
  language: AcpQuestionLanguage | (() => AcpQuestionLanguage),
): (props: AcpBinaryApprovalProps) => ReactNode {
  const resolve = typeof language === 'function' ? language : () => language
  return function AcpBinaryApprovalRenderer(props: AcpBinaryApprovalProps): ReactNode {
    return h(AcpBinaryApprovalCard, { ...props, language: resolve() })
  }
}
