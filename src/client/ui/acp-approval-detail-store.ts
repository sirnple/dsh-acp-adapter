import type { AcpApprovalDetailModel } from './acp-approval-view.ts'

export const MAX_ACP_APPROVAL_DETAILS = 128

export interface AcpApprovalDetailStoreOptions {
  readonly maxEntries?: number
}

export interface AcpApprovalDetailStore {
  set(key: string, detail: AcpApprovalDetailModel, options?: { readonly silent?: boolean }): void
  delete(key: string): void
  get(key: string | undefined): AcpApprovalDetailModel | undefined
  subscribe(listener: () => void): () => void
  /** Announce the staged entry after commit when listeners last saw older content. */
  commit(key: string): void
  clear(): void
}

/** Structural equality used to keep the stored snapshot reference stable. */
export function sameAcpApprovalDetail(
  a: AcpApprovalDetailModel | undefined,
  b: AcpApprovalDetailModel | undefined,
): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (a.command !== b.command) return false
  if (a.fields.length !== b.fields.length) return false
  for (let index = 0; index < a.fields.length; index++) {
    const left = a.fields[index]!
    const right = b.fields[index]!
    if (
      left.label !== right.label ||
      left.value !== right.value ||
      (left.code ?? false) !== (right.code ?? false) ||
      left.tone !== right.tone
    ) {
      return false
    }
  }
  return true
}

/** Synchronous per-request detail store. The card writes it before rendering
 * the native detail slot, so the first paint already has the structured view. */
export function createAcpApprovalDetailStore(options?: AcpApprovalDetailStoreOptions): AcpApprovalDetailStore {
  const maxEntries = Math.max(1, Math.floor(options?.maxEntries ?? MAX_ACP_APPROVAL_DETAILS))
  const entries = new Map<string, AcpApprovalDetailModel>()
  // Last snapshot exposed through emit(); silent render staging leaves it
  // untouched until the card's effect commits the content.
  const announced = new Map<string, AcpApprovalDetailModel>()
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of [...listeners]) listener()
  }
  return {
    set(key, detail, setOptions) {
      const previous = entries.get(key)
      if (previous !== undefined && sameAcpApprovalDetail(previous, detail)) return
      // Refresh insertion order for a changed value so FIFO evicts the oldest
      // still-relevant request rather than a recently updated one.
      if (previous !== undefined) entries.delete(key)
      entries.set(key, detail)
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next()
        if (oldest.done === true) break
        entries.delete(oldest.value)
        announced.delete(oldest.value)
      }
      if (setOptions?.silent !== true) {
        announced.set(key, detail)
        emit()
      }
    },
    delete(key) {
      if (entries.delete(key)) {
        announced.delete(key)
        emit()
      }
    },
    get(key) {
      return key === undefined ? undefined : entries.get(key)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    commit(key) {
      const current = entries.get(key)
      if (current === undefined) return
      const previous = announced.get(key)
      if (previous === undefined) {
        announced.set(key, current)
        return
      }
      if (sameAcpApprovalDetail(previous, current)) return
      announced.set(key, current)
      emit()
    },
    clear() {
      if (entries.size === 0) return
      entries.clear()
      announced.clear()
      emit()
    },
  }
}

export const acpApprovalDetailStore = createAcpApprovalDetailStore()
