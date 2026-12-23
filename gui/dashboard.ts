import ui from "@opencode/ui"
import type { Account, Range, Snapshot, UsageWindow } from "../src/schema"
import { allowanceWindows, quotaIsStale, selectedAccount } from "./selected-account.ts"

export const periods: { id: Range; label: string }[] = [
  { id: "day", label: "24 hours" },
  { id: "week", label: "7 days" },
  { id: "month", label: "30 days" },
  { id: "all", label: "All time" },
]

interface DashboardState {
  range: Range
  filter: string | null
  snapshot?: Snapshot
  now: number
  busy: boolean
  offline: boolean
  exporting: boolean
  exportMessage: string
  refresh: () => Promise<void>
  exportCsv: () => Promise<void>
  setRange: (value?: string) => void
  setFilter: (value?: string) => void
  openUsage: () => void
}

const count = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
const dateTime = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC"
const heading = (title: string) => ui.text(title, { size: 16, weight: "semibold" })
const muted = (text: string) => ui.text(text, { size: 12, color: "text-weak", wrap: true })
const warning = (text: string) => ui.text(text, { color: "status-warning", wrap: true })

function card(children: (UiNode | false | null | undefined)[]) {
  return ui.frame({ direction: "col", w: "full", pad: 12, gap: 8, fill: "surface-1", radius: 8 }, children)
}

function meter(window: UsageWindow, now: number, stale: boolean) {
  const left = window.usedPercent === null ? null : Math.max(0, Math.min(100, 100 - window.usedPercent))
  const reset = window.resetsAt === null ? "Reset time unavailable"
    : window.resetsAt <= now ? "Reset due · refresh to confirm"
      : `Resets ${dateTime(window.resetsAt)}`
  return ui.col({ w: "full", gap: 4 }, [
    ui.row({ w: "full", justify: "between", gap: 8 }, [
      ui.text(window.label, { wrap: true }),
      ui.text(left === null ? "Unknown" : `${Number(left.toFixed(1))}% left`, { weight: "semibold" }),
    ]),
    left !== null && ui.progressBar({
      w: "full", height: 6, value: left, max: 100,
      tone: left <= 10 ? "danger" : left <= 25 ? "warning" : "success",
    }),
    muted(stale ? `${reset} · Last known` : reset),
  ])
}

function accountCard(account: Account, now: number, offline: boolean, selected = false) {
  const quota = account.quota
  const stale = offline || quotaIsStale(account, now)
  const windows = selected ? allowanceWindows(account) : quota?.windows ?? []
  return card([
    selected && heading("Usage remaining"),
    ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
      ui.text(account.label, { weight: "semibold", wrap: true }),
      account.active && ui.badge({ text: "Selected", variant: "accent" }),
    ]),
    !selected && muted(quota?.plan ? `${quota.plan.toUpperCase()} plan` : account.connected ? "Connected" : "Disconnected"),
    quota?.allowed === false && warning("Codex limit reached"),
    account.error ? warning(account.error) : null,
    ...windows.map(window => meter(window, now, stale)),
    windows.length === 0 && muted("No allowance data available"),
    !selected && quota && (quota.unlimitedCredits || quota.credits !== null)
      ? muted(`Additional credits: ${quota.unlimitedCredits ? "Unlimited" : quota.credits}`)
      : null,
    !selected && muted(
      `${count(account.totals.total)} tokens · ${count(account.totals.requests)} requests · ` +
      `${account.totals.input ? Math.round(account.totals.cached / account.totals.input * 100) : 0}% input cached`,
    ),
    quota && muted(`Limits checked ${dateTime(quota.checkedAt)}${stale ? " · stale" : ""}`),
  ])
}

function activity(data: Snapshot) {
  const amount = data.range === "day" ? 2 : data.range === "week" ? 8 : data.range === "month" ? 31 : 30
  const totals = new Map(data.days.map(day => [day.day, day.total]))
  const days = Array.from({ length: amount }, (_, index) =>
    new Date(data.generatedAt - (amount - 1 - index) * 86_400_000).toISOString().slice(0, 10),
  )
  return card([
    heading("Token activity"),
    muted(data.range === "all" ? "Last 30 days · UTC" : "Daily totals · UTC"),
    ui.chart({
      w: "full", height: 120, kind: "bar", labels: days.map(day => day.slice(5)),
      series: [{ name: "Tokens", values: days.map(day => totals.get(day) ?? 0) }],
    }),
    muted(data.totals.total ? "Input + output; cached and reasoning tokens included." : "Activity appears as you use OpenCode."),
  ])
}

export function dashboard(view: View, state: DashboardState) {
  const data = state.snapshot
  const account = selectedAccount(data?.accounts ?? [])
  const recent = data?.recent.filter(record => !state.filter || record.accountID === state.filter) ?? []
  return ui.col({ w: "full", h: "full", scrollY: true, pad: 16, gap: 14 }, [
    ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
      heading("OpenAI usage"),
      ui.spacer(),
      ui.button({ text: state.busy ? "Syncing…" : "Refresh", disabled: state.busy, onPress: view.Handler(state.refresh) }),
      ui.button({ text: "ChatGPT usage ↗", onPress: view.Handler(state.openUsage) }),
    ]),
    muted("Codex allowances and OpenCode token activity"),
    state.offline && warning("Could not connect to the usage plugin. Refresh to try again."),
    account
      ? accountCard(account, state.now, state.offline, true)
      : muted(data ? "No saved OpenAI account selected." : state.offline ? "Selected account unavailable." : "Loading selected OpenAI account…"),
    ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
      ui.segmented({
        value: state.range, items: periods, label: "Token activity period",
        onChange: view.Handler(event => state.setRange(event.value)),
      }),
      ui.button({
        text: state.exporting ? "Exporting…" : "Export CSV",
        disabled: state.exporting || state.offline || !data || data.range !== state.range,
        onPress: view.Handler(state.exportCsv),
      }),
    ]),
    state.exportMessage ? muted(state.exportMessage) : null,
    ...(data ? [
      data.notice ? warning(data.notice) : null,
      card([
        heading(`${count(data.totals.total)} total tokens`),
        muted(`${count(data.totals.requests)} recorded requests`),
        muted(`Input: ${count(data.totals.input)} (${count(data.totals.cached)} cached) · Output: ${count(data.totals.output)} (${count(data.totals.reasoning)} reasoning)`),
      ]),
      heading(`Connected accounts (${data.accounts.filter(item => item.connected).length})`),
      muted("Allowances are current, independent of the selected period. The ChatGPT link uses your browser’s signed-in account."),
      ...data.accounts.map(item => accountCard(item, state.now, state.offline)),
      data.accounts.length === 0 && muted("Connect an OpenAI account in Settings → Providers to see it here."),
      activity(data),
      data.models.length > 0 && card([
        heading("By model"),
        ...data.models.map(model => muted(`${model.model} · ${count(model.total)} tokens · ${count(model.requests)} requests`)),
      ]),
      card([
        ui.row({ gap: 8, align: "center", wrap: true }, [
          heading("Recent requests"),
          ui.select({
            label: "Filter recent requests by account", value: state.filter ?? "",
            options: [{ value: "", label: "All accounts" }, ...data.accounts.map(item => ({ value: item.id, label: item.label }))],
            onChange: view.Handler(event => state.setFilter(event.value)),
          }),
        ]),
        recent.length ? ui.table({
          w: "full", h: Math.min(350, 28 + 28 * recent.length), stickyHeader: true,
          columns: [
            { key: "account", title: "Account / model", width: "45%" },
            { key: "input", title: "Input", align: "end" },
            { key: "output", title: "Output", align: "end" },
            { key: "when", title: "When (UTC)", width: 125 },
          ],
          rows: recent.map(record => ({
            id: record.id, account: `${record.accountLabel} · ${record.model} · ${record.source}`,
            input: count(record.input), output: count(record.output), when: dateTime(record.at).slice(0, -4),
          })),
        }) : muted("No recorded requests in this period."),
        muted("Showing up to 50 recent requests. The CSV includes every recorded request in the selected period."),
      ]),
      muted(`Tracking since ${dateTime(data.trackingSince)} · Last sync ${dateTime(data.generatedAt)}`),
      muted("Codex limits are account-wide. Token counts cover observed OpenCode Responses requests; they do not include ChatGPT website history or subscription charges."),
    ] : []),
  ])
}
