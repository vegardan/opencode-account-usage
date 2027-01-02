import ui from "@opencode/ui"
import type { Account, Range, Snapshot, UsageWindow } from "../src/schema"
import { allowanceTone, allowanceWindows, quotaIsStale, remainingPercent, selectedAccount } from "./selected-account.ts"
import { activityDays } from "./local-date.ts"

export const periods: { id: Range; label: string }[] = [
  { id: "day", label: "24 hours" },
  { id: "week", label: "7 days" },
  { id: "month", label: "30 days" },
  { id: "all", label: "All time" },
]

export const tabs = [
  { id: "overview", label: "Overview" },
  { id: "requests", label: "Requests" },
  { id: "accounts", label: "Accounts" },
] as const

export type DashboardTab = typeof tabs[number]["id"]
export type DashboardSurface = "panel" | "settings"

interface DashboardState {
  tab: DashboardTab
  range: Range
  filter: string | null
  page: number
  snapshot?: Snapshot
  now: number
  busy: boolean
  offline: boolean
  exporting: boolean
  exportMessage: string
  date: (at: number, style: DateStyle) => string
  localOffset: (at: number) => number
  refresh: () => Promise<void>
  exportCsv: () => Promise<void>
  setTab: (value?: string) => void
  setRange: (value?: string) => void
  setFilter: (value?: string) => void
  setPage: (page: number) => void
  openUsage: () => void
}

const count = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
const heading = (title: string) => ui.text(title, { size: 15, weight: "semibold", role: "heading" })
const muted = (text: string) => ui.text(text, { size: 12, color: "text-weak", wrap: true })
const warning = (text: string) => ui.text(text, { color: "status-warning", wrap: true })

function card(children: (UiNode | false | null | undefined)[]) {
  return ui.frame({ direction: "col", w: "full", pad: 12, gap: 8, fill: "surface-1", radius: 8 }, children)
}

function meter(window: UsageWindow, { now, date }: DashboardState, stale: boolean, compact = false) {
  const left = remainingPercent(window)
  const reset = window.resetsAt === null ? "Reset time unavailable"
    : window.resetsAt <= now ? "Reset due · refresh to confirm"
      : `Resets ${date(window.resetsAt, "monthDayTime")}`
  const layout = compact ? { grow: 1, minW: 120 } : { w: "full" as const }
  return ui.col({ key: window.id, ...layout, gap: 4 }, [
    ui.row({ w: "full", justify: "between", gap: 8 }, [
      ui.text(compact ? window.label.replace(/^Codex · /, "") : window.label, { grow: 1, shrink: true, wrap: true }),
      ui.text(left === null ? "Unknown" : `${Number(left.toFixed(1))}% left`, { weight: "semibold", noWrap: true }),
    ]),
    left !== null && ui.progressBar({
      w: "full", height: compact ? 4 : 6, value: left, max: 100,
      tone: stale ? "neutral" : allowanceTone(left), label: `${window.label} allowance remaining`,
    }),
    muted(stale && !compact ? `${reset} · Last known` : reset),
  ])
}

function selectedFirst(accounts: Account[]) {
  const selected = selectedAccount(accounts)
  return selected ? [selected, ...accounts.filter(account => account.id !== selected.id)] : accounts
}

function limitsOverview(accounts: Account[], state: DashboardState) {
  const connected = selectedFirst(accounts.filter(account => account.connected))
  return card([
    heading("Codex limits by account"),
    connected.length === 0 && muted("No OpenAI accounts connected."),
    ...connected.map(account => {
      const windows = allowanceWindows(account)
      const stale = state.offline || quotaIsStale(account, state.now)
      return ui.frame({
        key: account.id, w: "full", direction: "col", pt: 8, pb: 4, gap: 7,
        border: "border-weak", borderSides: [1, 0, 0, 0],
      }, [
        ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
          ui.text(account.label, { grow: 1, shrink: true, weight: "semibold", wrap: true }),
          account.active && ui.badge({ text: "Selected", variant: "accent" }),
          account.quota?.allowed === false && ui.badge({ text: "Limit reached", variant: "warning" }),
          stale && windows.length > 0 && ui.badge({ text: "Last known", variant: "subtle" }),
        ]),
        windows.length > 0
          ? ui.row({ w: "full", gap: 12, wrap: true }, windows.map(window => meter(window, state, stale, true)))
          : ui.text("Codex limits unavailable", { size: 12, color: "text-weak", wrap: true, help: account.error ?? undefined }),
      ])
    }),
  ])
}

function accountCard(account: Account, state: DashboardState) {
  const quota = account.quota
  const stale = state.offline || quotaIsStale(account, state.now)
  const windows = quota?.windows ?? []
  return card([
    ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
      ui.text(account.label, { grow: 1, shrink: true, weight: "semibold", wrap: true }),
      account.active && ui.badge({ text: "Selected", variant: "accent" }),
    ]),
    muted(quota?.plan ? `${quota.plan.toUpperCase()} plan` : account.connected ? "Connected" : "Disconnected"),
    quota?.allowed === false && warning("Codex limit reached"),
    account.error ? warning(account.error) : null,
    ...windows.map(window => meter(window, state, stale)),
    windows.length === 0 && muted("No allowance data available"),
    quota && (quota.unlimitedCredits || quota.credits !== null)
      ? muted(`Additional credits: ${quota.unlimitedCredits ? "Unlimited" : quota.credits}`)
      : null,
    muted(
      `${count(account.totals.total)} tokens · ${count(account.totals.requests)} requests · ` +
      `${account.totals.input ? Math.round(account.totals.cached / account.totals.input * 100) : 0}% input cached`,
    ),
    quota && muted(`Limits checked ${state.date(quota.checkedAt, "monthDayTime")}${stale ? " · stale" : ""}`),
  ])
}

function activity(data: Snapshot, offset: number) {
  const days = activityDays(data.range, data.generatedAt, data.days, offset)
  const last = days.length - 1
  const labelStep = Math.ceil(last / 5)
  return card([
    heading("Token activity"),
    muted(data.range === "all" ? "Last 30 days · local time" : "Daily totals · local time"),
    ui.chart({
      w: "full", height: 120, kind: "bar",
      labels: days.map((day, index) =>
        index === last || (index % labelStep === 0 && index <= last - labelStep) ? day.day.slice(5) : ""),
      series: [{ name: "Tokens", values: days.map(day => day.total) }],
    }),
    muted(data.totals.total ? "Input + output; cached and reasoning tokens included." : "Activity appears as you use OpenCode."),
  ])
}

function overview(data: Snapshot, state: DashboardState) {
  return [
    card([
      heading(`${count(data.totals.total)} total tokens`),
      muted(`${count(data.totals.requests)} recorded requests`),
      muted(`Input: ${count(data.totals.input)} · ${count(data.totals.cached)} cached`),
      muted(`Output: ${count(data.totals.output)} · ${count(data.totals.reasoning)} reasoning`),
    ]),
    activity(data, state.localOffset(data.generatedAt)),
    data.models.length > 0 && card([
      heading("By model"),
      ...data.models.map(model => muted(`${model.model} · ${count(model.total)} tokens · ${count(model.requests)} requests`)),
    ]),
    muted(`Tracking since ${state.date(data.trackingSince, "monthDayYearTime")}`),
    muted(`Last sync ${state.date(data.generatedAt, "monthDayTime")}`),
  ]
}

function requests(view: View, data: Snapshot, state: DashboardState) {
  const recent = data.recent.filter(record => !state.filter || record.accountID === state.filter)
  const pageSize = 8
  const lastPage = Math.max(0, Math.ceil(recent.length / pageSize) - 1)
  const page = Math.min(state.page, lastPage)
  const start = page * pageSize
  const visible = recent.slice(start, start + pageSize)

  return [
    ui.row({ w: "full", gap: 8, align: "center", justify: "between", wrap: true }, [
      heading("Recent requests"),
      ui.select({
        w: 150, label: "Filter recent requests by account", value: state.filter ?? "",
        options: [{ value: "", label: "All accounts" }, ...data.accounts.map(item => ({ value: item.id, label: item.label }))],
        onChange: view.Handler(event => state.setFilter(event.value)),
      }),
    ]),
    recent.length > 0 && ui.row({ w: "full", align: "center", justify: "between", gap: 8, wrap: true }, [
      muted(`${start + 1}–${start + visible.length} of ${recent.length}`),
      lastPage > 0 && ui.row({ gap: 4 }, [
        ui.button({ text: "Previous", label: "Previous requests", size: "small", disabled: page === 0, onPress: view.Handler(() => state.setPage(page - 1)) }),
        ui.button({ text: "Next", label: "Next requests", size: "small", disabled: page === lastPage, onPress: view.Handler(() => state.setPage(page + 1)) }),
      ]),
    ]),
    ...visible.map(record => ui.frame({
      key: `${record.accountID}/${record.id}`, w: "full",
      direction: "col", px: 12, py: 8, gap: 4, fill: "surface-1", radius: 6,
    }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 8, wrap: true }, [
        ui.text(record.accountLabel, { grow: 1, shrink: true, weight: "semibold", wrap: true }),
        muted(state.date(record.at, "monthDayTime")),
      ]),
      muted(`${record.model} · ${record.source}`),
      ui.text(`${count(record.input)} input  ·  ${count(record.output)} output`, { size: 12, tabular: true, wrap: true }),
    ])),
    recent.length === 0 && card([muted("No recorded requests for this period and account.")]),
    muted("Up to 50 recent requests are shown here. Export CSV includes every recorded request in the selected period."),
  ]
}

function accounts(view: View, data: Snapshot, state: DashboardState) {
  const ordered = selectedFirst(data.accounts)
  return [
    ui.row({ w: "full", align: "center", justify: "between", gap: 8, wrap: true }, [
      heading(`Connected accounts (${data.accounts.filter(item => item.connected).length})`),
      ui.button({ text: "ChatGPT usage", icon: "arrow-up-right", size: "small", onPress: view.Handler(state.openUsage) }),
    ]),
    muted("Codex limits are current and account-wide. Token counts are for the selected period."),
    ...ordered.map(account => accountCard(account, state)),
    ordered.length === 0 && card([muted("Connect an OpenAI account in Settings → Providers to see it here.")]),
    muted("ChatGPT usage opens the account signed in to your browser."),
  ]
}

export function dashboard(view: View, state: DashboardState, surface: DashboardSurface) {
  const data = state.snapshot?.range === state.range ? state.snapshot : undefined
  const content = !data ? [] : ({
    overview: () => overview(data, state),
    requests: () => requests(view, data, state),
    accounts: () => accounts(view, data, state),
  })[state.tab]()
  const inPanel = surface === "panel"
  // Settings already scrolls the page and measures this contribution by its content height.
  const bodyLayout = inPanel ? { grow: 1, minH: 0, scrollY: true, clip: true } : {}
  return ui.col({ w: "full", h: inPanel ? "full" : undefined }, [
    ui.frame({
      w: "full", direction: "col", px: 14, pt: 10, gap: 6, border: "border-weak", borderSides: [0, 0, 1, 0],
    }, [
      ui.row({ w: "full", gap: 6, align: "center" }, [
        ui.text("OpenAI usage", { grow: 1, shrink: true, truncate: true, size: 16, weight: "semibold", role: "heading" }),
        ui.iconButton({
          icon: "refresh", label: state.busy ? "Syncing usage" : "Refresh usage", help: "Refresh usage",
          disabled: state.busy, onPress: view.Handler(state.refresh),
        }),
        ui.iconButton({
          icon: "download", label: state.exporting ? "Exporting CSV" : "Export CSV", help: "Export CSV",
          disabled: state.exporting || state.offline || !data, onPress: view.Handler(state.exportCsv),
        }),
      ]),
      ui.tabs({
        w: "full", label: "Account usage views", value: state.tab, items: [...tabs], variant: "underline",
        onChange: view.Handler(event => state.setTab(event.value)),
      }),
    ]),
    ui.col({ key: state.tab, w: "full", ...bodyLayout, pad: 14, gap: 12 }, [
      state.offline && warning("Could not connect to the usage plugin. Refresh to try again."),
      state.tab === "overview" && state.snapshot && limitsOverview(state.snapshot.accounts, state),
      ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
        muted("Activity period"),
        ui.select({
          w: 130, label: "Token activity period", value: state.range,
          options: periods.map(period => ({ value: period.id, label: period.label })),
          onChange: view.Handler(event => state.setRange(event.value)),
        }),
      ]),
      state.exportMessage ? muted(state.exportMessage) : null,
      data?.notice ? warning(data.notice) : null,
      !data && !state.offline && card([muted("Loading usage…")]),
      ...content,
    ]),
  ])
}
