import ui from "@opencode/ui"
import type { Snapshot } from "../src/schema"
import { allowanceTone, allowanceWindows, quotaIsStale, remainingPercent, selectedAccount } from "./selected-account.ts"
import { localDay } from "./local-date.ts"

export function usageSidebar(view: View, options: {
  snapshot?: Snapshot
  offline: boolean
  now: number
  localOffset: (at: number) => number
  date: (at: number, style: "time" | "monthDayTime" | "monthDayYearTime") => string
  open: () => void
  openAccounts: (anchor: Pick<MenuOpenSpec, "anchorKey" | "x" | "y">) => Promise<void>
  switchingAccount: boolean
}) {
  const { snapshot, offline, now, localOffset, date, open, openAccounts, switchingAccount } = options
  const account = selectedAccount(snapshot?.accounts ?? [])
  const name = account?.label.trim() || "OpenAI"
  const windows = account ? allowanceWindows(account) : []
  const stale = !!account && windows.length > 0 && (offline || quotaIsStale(account, now))
  const today = localDay(now, localOffset(now))
  const anchorKey = "openai-account-picker"
  const unavailable = offline ? "Usage service unavailable"
    : !snapshot ? "Loading Codex limits…"
    : account ? "Codex limits unavailable"
    : "No OpenAI account selected"

  return ui.frame({
    w: "full", direction: "col", pad: 10, gap: 8,
    fill: "surface-1", border: "border-weak", radius: 8,
    onContextMenu: view.Handler(({ x, y }) => openAccounts(x === undefined || y === undefined ? { anchorKey } : { x, y })),
  }, [
    ui.frame({
      w: "full", direction: "row", gap: 8, align: "center", px: 4, py: 3,
      radius: 4, hover: "surface-2", cursor: "pointer", role: "button", focusable: true,
      label: "Open account usage", onPress: view.Handler(open),
    }, [
      ui.icon("status", { size: 16 }),
      ui.text("Account usage", { grow: 1, shrink: true, truncate: true, weight: "semibold", size: 12 }),
      ui.icon("chevron-right", { size: 14, color: "text-weak" }),
    ]),
    ui.frame({
      key: anchorKey, w: "full", direction: "row", align: "center", gap: 6, px: 4, py: 2,
      radius: 4, hover: "surface-2", cursor: "pointer", role: "button", focusable: true,
      label: account ? `Switch OpenAI account (${name} selected)` : "Switch OpenAI account",
      help: "Switch OpenAI account", menuTrigger: true, disabled: switchingAccount,
      onPress: view.Handler(() => openAccounts({ anchorKey })),
    }, [
      ui.text(switchingAccount ? "Switching account…" : account ? name : "OpenAI accounts", {
        grow: 1, shrink: true, truncate: true, size: 12,
      }),
      ui.icon("chevron-down", { size: 13, color: "text-weak" }),
    ]),
    (account?.quota?.allowed === false || stale) && ui.text(
      [account?.quota?.allowed === false ? "Codex limit reached" : null, stale ? "Last known" : null]
        .filter(Boolean).join(" · "),
      { size: 11, color: "status-warning", wrap: true },
    ),
    windows.length === 0 && ui.text(unavailable, {
      size: 11, color: "text-weak", wrap: true, help: account?.error ?? undefined,
    }),
    ...windows.map(window => {
      const remaining = remainingPercent(window)
      const label = window.label.replace(/^Codex · /, "")
      const reset = window.resetsAt
      const resetLabel = reset === null ? "Reset time unavailable"
        : reset <= now ? "Reset due · open to refresh"
        : `Resets ${date(reset, localDay(reset, localOffset(reset)) === today ? "time" : "monthDayTime")}`
      return ui.col({ key: window.id, w: "full", gap: 3 }, [
        ui.row({ w: "full", justify: "between", gap: 4 }, [
          ui.text(label === "Window" ? "Codex limit" : `${label} limit`, { size: 11, color: "text-weak" }),
          ui.text(remaining === null ? "Unknown" : `${Number(remaining.toFixed(1))}% left`, {
            size: 11, tabular: true, weight: "semibold",
          }),
        ]),
        remaining !== null && ui.progressBar({
          w: "full", height: 3, value: remaining, label: `${label} allowance remaining`,
          tone: stale ? "neutral" : allowanceTone(remaining),
        }),
        ui.text(resetLabel, {
          size: 10, color: "text-weak", wrap: true,
          help: reset === null ? undefined : date(reset, "monthDayYearTime"),
        }),
      ])
    }),
  ])
}
