import plugin from "@opencode/plugin"
import type { Range, Snapshot } from "../src/schema"
import { dashboard, periods, tabs, type DashboardSurface, type DashboardTab } from "./dashboard.ts"
import { usageSidebar } from "./sidebar.ts"

function rpcOutput<T extends object>(response: ServerResponse<T | { output: T }>): T {
  if (!response.ok || !response.json) throw new Error("Account usage request failed")
  return "output" in response.json ? response.json.output : response.json
}

export default plugin.defineWindow(ctx => {
  const Server = ctx.GetService("Server")
  const Layout = ctx.GetService("Layout")
  const Sessions = ctx.GetService("Sessions")
  const System = ctx.GetService("System")
  const I18n = ctx.GetService("I18n")
  const Menu = ctx.GetService("Menu")
  const Toast = ctx.GetService("Toast")
  const Workspace = ctx.GetService("Workspace")
  const date = (at: number, style: DateStyle) => I18n.Date(at, style)
  const localOffset = (at: number) => System.UtcOffset(at)
  const changed = ctx.CreateSignal()
  let tab: DashboardTab = "overview"
  let range: Range = "week"
  let filter: string | null = null
  let page = 0
  let snapshot: Snapshot | undefined
  let busy = false
  let offline = false
  let exporting = false
  let switchingAccount = false
  let exportMessage = ""
  let request = 0

  async function refresh() {
    const current = ++request
    busy = true
    changed.Fire()
    try {
      const result = await Server.RpcAsync<Snapshot | { output: Snapshot }>("account-usage", "snapshot", { range })
      if (current !== request) return
      snapshot = rpcOutput(result)
      offline = false
      if (filter && !snapshot.accounts.some(account => account.id === filter)) {
        filter = null
        page = 0
      }
    } catch {
      if (current === request) offline = true
    } finally {
      if (current === request) {
        busy = false
        changed.Fire()
      }
    }
  }

  function reloadAccounts() {
    snapshot = undefined
    task.spawn(refresh)
  }

  async function exportCsv() {
    if (exporting) return
    exporting = true
    exportMessage = ""
    changed.Fire()
    try {
      type Csv = { filename: string; csv: string }
      const result = await Server.RpcAsync<Csv | { output: Csv }>("account-usage", "export", { range })
      const { filename, csv } = rpcOutput(result)
      const saved = await Workspace.SaveDownloadAsync(filename, "\uFEFF" + csv)
      if (!saved.path) throw new Error("Save failed")
      exportMessage = `Saved ${saved.path}`
    } catch {
      exportMessage = "Could not export the CSV. Please try again."
    } finally {
      exporting = false
      changed.Fire()
    }
  }

  function open() {
    if (Sessions.Routed()) Layout.OpenPanel("overview")
    else Layout.OpenSettings("account-usage")
  }

  async function openAccounts(anchor: Pick<MenuOpenSpec, "anchorKey" | "x" | "y">) {
    if (switchingAccount) return
    const canSwitch = Server.CanWrite()
    const accounts = snapshot?.accounts.filter(account => account.connected) ?? []
    const items: MenuEntry[] = accounts.length > 0
      ? accounts.map(account => ({
        id: account.id, title: account.label, checked: account.active, enabled: canSwitch,
      }))
      : [{ title: offline ? "Account list unavailable" : snapshot ? "No OpenAI accounts connected" : "Loading accounts…", enabled: false }]
    const accountID = await Menu.OpenAsync({
      ...anchor, label: "Switch OpenAI account", side: "top", minWidth: 185,
      items: [{ kind: "group", title: canSwitch ? "OpenAI accounts" : "OpenAI accounts · read only" }, ...items],
    })
    if (!accountID || switchingAccount || !Server.CanWrite()) return
    const account = snapshot?.accounts.find(item => item.id === accountID && item.connected)
    if (!account || account.active) return

    switchingAccount = true
    changed.Fire()
    try {
      const result = await Server.RpcAsync<{ accountID: string } | { output: { accountID: string } }>(
        "account-usage", "switchAccount", { accountID },
      )
      if (rpcOutput(result).accountID !== accountID) throw new Error("Account switch was not confirmed")
      Toast.Success("OpenAI account switched", account.label)
      await refresh()
    } catch {
      Toast.Error("Could not switch OpenAI account", "Try again or switch in Settings → Providers.")
    } finally {
      switchingAccount = false
      changed.Fire()
    }
  }

  function render(view: View, surface: DashboardSurface) {
    return view.Memo(`account-usage-${surface}`, changed.Version(), () =>
      dashboard(view, {
        tab, range, filter, page, snapshot, busy, offline, exporting, exportMessage,
        now: System.Now(), date, localOffset,
        refresh,
        exportCsv,
        setTab(value) {
          const next = tabs.find(item => item.id === value)
          if (!next || next.id === tab) return
          tab = next.id
          changed.Fire()
        },
        setRange(value) {
          const next = periods.find(period => period.id === value)
          if (!next || next.id === range) return
          range = next.id
          page = 0
          exportMessage = ""
          task.spawn(refresh)
        },
        setFilter(value) {
          filter = value || null
          page = 0
          changed.Fire()
        },
        setPage(next) {
          page = next
          changed.Fire()
        },
        openUsage: () => System.OpenExternal("https://chatgpt.com/settings/usage"),
      }, surface),
    )
  }

  ctx.AddPanel({ id: "overview", title: "Account usage", width: 780, fallback: true, render: view => render(view, "panel") })
  ctx.AddSettingsPage({
    id: "account-usage", title: "Account usage",
    entries: [{ id: "overview", title: "OpenAI account usage", keywords: "codex chatgpt tokens quota limits accounts" }],
    render: view => render(view, "settings"),
  })
  ctx.AddCommand({
    id: "open", title: "Open account usage", keywords: "openai codex chatgpt tokens quota",
    slash: { name: "account-usage" }, run: open,
  })
  ctx.AddSlot({
    id: "usage", at: "sidebar.footer",
    render: view => view.Memo("usage-sidebar", changed.Version(), () =>
      usageSidebar(view, { snapshot, offline, now: System.Now(), date, localOffset, open, openAccounts, switchingAccount }),
    ),
  })

  Server.OnEvent<{ integrationID: string }>("credential.switched").Connect(event => {
    if (event.data.integrationID === "openai" && !switchingAccount) task.spawn(refresh)
  })
  Server.OnEvent<{ integrationID: string }>("credential.updated").Connect(event => {
    if (event.data.integrationID === "openai") reloadAccounts()
  })
  I18n.Changed.Connect(() => changed.Fire())
  Server.Connected.Connect(connected => {
    if (connected) reloadAccounts()
  })
  setInterval(() => { if (!busy) task.spawn(refresh) }, 60_000)
  task.spawn(refresh)
})
