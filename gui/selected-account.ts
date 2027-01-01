import type { Account, UsageWindow } from "../src/schema"

export function selectedAccount(accounts: Account[]): Account | undefined {
  return accounts.find(account => account.active && account.connected)
}

export function allowanceWindows(account: Account) {
  // Keep simultaneous limits separate: combining them into one percentage is misleading.
  // Code-review and model-specific allowances remain in the detailed account cards.
  return account.quota?.windows.filter(window => window.id.startsWith("codex/")) ?? []
}

export function quotaIsStale(account: Account, now: number) {
  return account.status !== "ok" || !account.quota || now - account.quota.checkedAt > 120_000
}

export function remainingPercent(window: UsageWindow) {
  return window.usedPercent === null ? null : 100 - window.usedPercent
}

export function allowanceTone(remaining: number) {
  return remaining <= 10 ? "danger" : remaining <= 25 ? "warning" : "success"
}
