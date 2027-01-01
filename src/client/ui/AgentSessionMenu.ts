import { createElement as h, useRef } from 'react'
import type { ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular,
  IconCodeOutlineMedium,
  IconEnhanceOutlineMedium,
  IconPlanOutlineMedium,
  IconQuestionOutlineMedium,
  IconRefreshOutlineMedium,
  IconShieldOutlineMedium,
  IconShieldOutlineRegular,
  IconSlidersTwoOutlineMedium,
  Menu,
  PermissionIconAutoReviewMedium,
  PermissionIconAutoReviewRegular,
  PermissionIconFullAccessMedium,
  PermissionIconFullAccessRegular,
  PermissionIconReadOnlyMedium,
  PermissionIconReadOnlyRegular,
  PermissionIconWorkspaceWriteMedium,
  PermissionIconWorkspaceWriteRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  bypassChoice,
  nativePermissionPresetOf,
  permissionGroup,
  primaryAgentControlGroup,
} from './agent-session-controls.ts'
import type {
  AgentControlChoice,
  AgentControlGroup,
  AgentControlTranslate,
  NativePermissionPreset,
} from './agent-session-controls.ts'
import { adapterPackage } from './portal-scope.ts'
import css from './AcpAgentControl.module.css'
import type { AcpNativeCommandDirectory } from '../../contract/remote.ts'

type Props = {
  readonly groups: readonly AgentControlGroup[]
  /** @deprecated Native Agent commands are bridged to DSH's `/` menu; kept only for caller compatibility. */
  readonly nativeCommands?: AcpNativeCommandDirectory & { readonly owner: string }
  readonly footer?: readonly MenuEntry[]
  readonly label: string
  readonly agentIcon?: ReactNode
  readonly primaryGroup?: AgentControlGroup | undefined
  readonly pendingIntent?: boolean
  readonly status?: string | undefined
  readonly unconfirmed?: boolean
  readonly actions?: readonly { id: string; label: string; run(): void }[]
  readonly t: AgentControlTranslate
  readonly open: boolean
  readonly disabled?: boolean
  readonly side?: 'top' | 'bottom'
  readonly align?: 'start' | 'end'
  readonly onOpenChange: (open: boolean) => void
  readonly onSelect: (choice: AgentControlChoice) => void
}

/** Known ACP ids only select artwork. They never grant a permission or add a setting. */
function nativePermissionIcon(preset: NativePermissionPreset, size: number, surface: 'trigger' | 'menu') {
  const medium = surface === 'trigger'
  switch (preset) {
    case 'read-only':
      return h(medium ? PermissionIconReadOnlyMedium : PermissionIconReadOnlyRegular, { size })
    case 'workspace-write':
    case 'default':
      return h(medium ? PermissionIconWorkspaceWriteMedium : PermissionIconWorkspaceWriteRegular, { size })
    case 'auto':
      return h(medium ? PermissionIconAutoReviewMedium : PermissionIconAutoReviewRegular, { size })
    case 'dont-ask':
      return h(medium ? IconShieldOutlineMedium : IconShieldOutlineRegular, { size })
    case 'bypass':
    case 'danger-full-access':
      return h(medium ? PermissionIconFullAccessMedium : PermissionIconFullAccessRegular, { size })
  }
}

function controlIcon(
  group: AgentControlGroup | undefined,
  choice: AgentControlChoice | undefined,
  size: number,
  surface: 'trigger' | 'menu' = 'menu',
) {
  if (group !== undefined && (group.kind === 'mode' || permissionGroup(group))) {
    const write = choice?.write
    const value = write?.kind === 'mode' ? write.id : write?.value
    const preset = nativePermissionPresetOf(value)
    if (preset !== undefined) return nativePermissionIcon(preset, size, surface)
    switch (value) {
      case 'accept-edits':
      case 'code':
      case 'build':
      case 'agent':
        return h(IconCodeOutlineMedium, { size })
      case 'smart':
        return h(IconEnhanceOutlineMedium, { size })
      case 'ask':
      case 'alwaysAsk':
        return h(IconQuestionOutlineMedium, { size })
      case 'plan':
      case 'architect':
        return h(IconPlanOutlineMedium, { size })
    }
  }
  return h(IconSlidersTwoOutlineMedium, { size })
}

/** DSH owns menu placement, keyboard navigation and the narrow single-page submenu. */
export function AgentSessionMenu({
  groups,
  footer,
  label,
  agentIcon,
  primaryGroup,
  pendingIntent,
  status,
  actions,
  t,
  open,
  disabled,
  side = 'top',
  align = 'start',
  onOpenChange,
  onSelect,
}: Props): ReactNode {
  const anchor = useRef<HTMLButtonElement>(null)
  // Only the permission mode roster belongs in this dropdown. Every other
  // Agent option is rendered by the native model menu.
  const primary = primaryGroup ?? primaryAgentControlGroup(groups)
  const main = primary?.choices.find((choice) => choice.current)
  const warn = bypassChoice(primary, main)
  const compactIcon = !warn && agentIcon
  const title = [...(primary ? [primary.name, label] : [t('agentControlTooltip')]), ...(status ? [status] : [])].join(
    ' · ',
  )
  const choices = new Map<string, AgentControlChoice>()
  let selectedId: string | undefined
  const hidePrimaryTitle = primary !== undefined && (actions?.length ?? 0) === 0 && !primary.description
  const rows = (group: AgentControlGroup): MenuEntry[] => {
    const result: MenuEntry[] =
      hidePrimaryTitle && group.id === primary?.id ? [] : [{ type: 'label', id: 'setting-title', text: group.name }]
    if (group.description) result.push({ type: 'label', id: 'setting-description', text: group.description })
    group.choices.forEach((choice, index) => {
      if (choice.group !== undefined && choice.group !== group.choices[index - 1]?.group)
        result.push({ type: 'label', id: `group:${index}`, text: choice.group })
      const id = JSON.stringify([group.id, choice.id])
      choices.set(id, choice)
      if (choice.current) selectedId = id
      result.push({
        id,
        disabled: choice.disabled,
        // Native Menu owns the checkmark on this single page.
        icon: group.kind === 'mode' || permissionGroup(group) ? controlIcon(group, choice, 14) : undefined,
        label: h(
          'span',
          {
            'data-plugin': adapterPackage,
            className: css.choice,
            'aria-current': choice.current || undefined,
            'data-acp-choice-current': choice.current || undefined,
          },
          choice.label,
          choice.description && h('small', { className: css.choiceDescription }, choice.description),
        ),
      })
    })
    return result
  }
  const items = primary ? rows(primary) : []
  if (actions?.length) items.push({ type: 'separator', id: 'settings-divider' })
  for (const action of actions ?? [])
    items.push({ id: `action:${action.id}`, label: action.label, icon: h(IconRefreshOutlineMedium, { size: 14 }) })
  if (items.length === 0)
    items.push({
      id: 'unavailable',
      label: h('span', null, t('agentControlUnavailable')),
      disabled: true,
    })
  return h(
    'span',
    {
      className: css.menuAnchor,
      'data-acp-intent-pending': pendingIntent || undefined,
    },
    h(Menu, {
      open,
      portal: true,
      autoFocus: true,
      side,
      align,
      items,
      returnFocus: () => anchor.current,
      selectedId,
      submenuBackLabel: t('agentControlBack'),
      onClose: () => onOpenChange(false),
      onSelect: (id: string) => {
        const action = actions?.find((candidate) => `action:${candidate.id}` === id)
        if (action !== undefined) {
          onOpenChange(false)
          action.run()
          return
        }
        const choice = choices.get(id)
        if (choice === undefined || choice.disabled || disabled) return
        onOpenChange(false)
        onSelect(choice)
      },
      anchor: h(Tooltip, {
        label: title,
        delayMs: 500,
        portal: true,
        side: 'top',
        disabled: open,
        children: h(
          'button',
          {
            ref: anchor,
            type: 'button',
            'data-acp-agent-menu-trigger': '',
            'data-with-agent-icon': compactIcon ? '' : undefined,
            'aria-description': status,
            'aria-busy': disabled || undefined,
            className: css.trigger,
            'aria-disabled': disabled || undefined,
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            onClick: () => {
              if (disabled) return
              onOpenChange(!open)
            },
          },
          h('span', { className: css.triggerIcon, 'aria-hidden': true }, controlIcon(primary, main, 16, 'trigger')),
          compactIcon && h('span', { className: css.compactAgentIcon, 'aria-hidden': true }, compactIcon),
          h('span', { className: css.triggerText }, h('span', { className: css.triggerLabel }, label)),
          h(IconChevronDownOutlineRegular, {
            size: 12,
            className: `${css.chevron}${open ? ` ${css.chevronOpen}` : ''}`,
          }),
        ),
      }),
      ...(footer === undefined || footer.length === 0 ? {} : { footer }),
    }),
  )
}
