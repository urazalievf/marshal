import AppKit
import EventKit

// Marshal Helper: the only part of Marshal that touches Calendar, Reminders and Mail. macOS grants those to an app, not to a
// background script, so Marshal opens this small app with one command, it writes one JSON file and quits.
//   Marshal Helper <command> <input.json> <output.json>
// It never sends mail: mail-draft opens a visible draft in Mail, and sending stays with the person.

let args = CommandLine.arguments
let iso = ISO8601DateFormatter()
typealias Obj = [String: Any]

struct Fail: Error { let text: String }

func readInput(_ path: String) -> Obj {
  guard let d = FileManager.default.contents(atPath: path),
        let o = try? JSONSerialization.jsonObject(with: d) as? Obj else { return [:] }
  return o
}

func writeOutput(_ value: Any, to path: String) {
  guard let d = try? JSONSerialization.data(withJSONObject: value) else { return }
  let tmp = path + ".part"
  FileManager.default.createFile(atPath: tmp, contents: d, attributes: [.posixPermissions: 0o600])
  rename(tmp, path)
}

func date(_ o: Obj, _ key: String) throws -> Date {
  guard let s = o[key] as? String, let d = iso.date(from: s) else { throw Fail(text: "\(key) must be an ISO date") }
  return d
}

func str(_ o: Obj, _ key: String, max: Int = 500) -> String? {
  guard let s = o[key] as? String else { return nil }
  let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
  return t.isEmpty ? nil : String(t.prefix(max))
}

// ---------- Calendar and Reminders ----------

let store = EKEventStore()

func access(_ type: EKEntityType) -> String {
  switch EKEventStore.authorizationStatus(for: type) {
  case .fullAccess: return "allowed"
  case .writeOnly: return "write-only"
  case .notDetermined: return "not-asked"
  default: return "denied"
  }
}

func need(_ type: EKEntityType) throws {
  if access(type) != "allowed" { throw Fail(text: type == .event ? "no-calendar-access" : "no-reminders-access") }
}

func ask(_ type: EKEntityType) async -> String {
  _ = try? await (type == .event ? store.requestFullAccessToEvents() : store.requestFullAccessToReminders())
  return access(type)
}

func eventJson(_ e: EKEvent) -> Obj {
  ["id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": iso.string(from: e.startDate),
   "end": iso.string(from: e.endDate), "allDay": e.isAllDay, "location": e.location ?? "",
   "calendar": e.calendar.title, "writable": e.calendar.allowsContentModifications,
   "repeats": e.hasRecurrenceRules,
   // Someone else made it, so its title is their text.
   "invited": e.organizer.map { !$0.isCurrentUser } ?? e.hasAttendees]
}

func events(_ o: Obj) throws -> Any {
  try need(.event)
  let p = store.predicateForEvents(withStart: try date(o, "from"), end: try date(o, "to"), calendars: nil)
  return store.events(matching: p).sorted { $0.startDate < $1.startDate }.prefix(400).map(eventJson)
}

func calendarNamed(_ name: String?, _ type: EKEntityType) -> EKCalendar? {
  if let name { return store.calendars(for: type).first { $0.title == name && $0.allowsContentModifications } }
  return type == .event ? store.defaultCalendarForNewEvents : store.defaultCalendarForNewReminders()
}

func addEvent(_ o: Obj) throws -> Any {
  try need(.event)
  guard let title = str(o, "title", max: 200) else { throw Fail(text: "title is missing") }
  guard let cal = calendarNamed(str(o, "calendar"), .event) else { throw Fail(text: "no such calendar, or it is read-only") }
  let e = EKEvent(eventStore: store)
  e.title = title
  e.startDate = try date(o, "start")
  e.endDate = try date(o, "end")
  e.isAllDay = o["allDay"] as? Bool ?? false
  e.location = str(o, "location")
  e.notes = str(o, "notes", max: 4000)
  e.calendar = cal
  if let m = o["alertMinutes"] as? Double { e.addAlarm(EKAlarm(relativeOffset: -m * 60)) }
  try store.save(e, span: .thisEvent)
  return eventJson(e)
}

// Moves or renames one event (one occurrence of a repeating one) and returns how it was, so Marshal can undo it.
func updateEvent(_ o: Obj) throws -> Any {
  try need(.event)
  guard let id = str(o, "id"), let e = store.event(withIdentifier: id) else { throw Fail(text: "that event is gone") }
  guard e.calendar.allowsContentModifications else { throw Fail(text: "that calendar is read-only") }
  if e.hasRecurrenceRules { throw Fail(text: "Marshal does not change repeating events") }
  if e.hasAttendees { throw Fail(text: "Marshal does not change events with other people in them") }
  let before = eventJson(e)
  if let t = str(o, "title", max: 200) { e.title = t }
  if o["start"] != nil { e.startDate = try date(o, "start") }
  if o["end"] != nil { e.endDate = try date(o, "end") }
  try store.save(e, span: .thisEvent)
  return ["before": before, "after": eventJson(e)]
}

func removeEvent(_ o: Obj) throws -> Any {
  try need(.event)
  guard let id = str(o, "id"), let e = store.event(withIdentifier: id) else { return ["gone": true] }
  if e.hasRecurrenceRules || e.hasAttendees { throw Fail(text: "Marshal does not remove repeating or shared events") }
  try store.remove(e, span: .thisEvent)
  return ["removed": true]
}

func reminderJson(_ r: EKReminder) -> Obj {
  var due: Any = NSNull()
  if let c = r.dueDateComponents, let d = Calendar.current.date(from: c) { due = iso.string(from: d) }
  return ["id": r.calendarItemIdentifier, "title": r.title ?? "", "list": r.calendar.title, "due": due,
          "timed": r.dueDateComponents?.hour != nil, "priority": r.priority]
}

func reminders() async throws -> Any {
  try need(.reminder)
  let p = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)
  return await withCheckedContinuation { (k: CheckedContinuation<Data, Never>) in
    store.fetchReminders(matching: p) { found in
      let list = (found ?? []).prefix(500).map(reminderJson)
      k.resume(returning: (try? JSONSerialization.data(withJSONObject: Array(list))) ?? Data("[]".utf8))
    }
  }
}

func addReminder(_ o: Obj) throws -> Any {
  try need(.reminder)
  guard let title = str(o, "title", max: 200) else { throw Fail(text: "title is missing") }
  guard let list = calendarNamed(str(o, "list"), .reminder) else { throw Fail(text: "no such list") }
  let r = EKReminder(eventStore: store)
  r.title = title
  r.notes = str(o, "notes", max: 4000)
  r.calendar = list
  if o["due"] != nil {
    let d = try date(o, "due")
    let timed = o["timed"] as? Bool ?? true
    r.dueDateComponents = Calendar.current.dateComponents(timed ? [.year, .month, .day, .hour, .minute] : [.year, .month, .day], from: d)
    if timed { r.addAlarm(EKAlarm(absoluteDate: d)) }
  }
  try store.save(r, commit: true)
  return reminderJson(r)
}

func reminder(_ o: Obj) throws -> EKReminder {
  try need(.reminder)
  guard let id = str(o, "id"), let r = store.calendarItem(withIdentifier: id) as? EKReminder else { throw Fail(text: "that reminder is gone") }
  return r
}

// ---------- Mail, through its own scripting interface ----------

func script(_ source: String) throws -> NSAppleEventDescriptor {
  var err: NSDictionary?
  guard let s = NSAppleScript(source: source) else { throw Fail(text: "bad script") }
  let r = s.executeAndReturnError(&err)
  if let err {
    let code = err[NSAppleScript.errorNumber] as? Int ?? 0
    if code == -1743 { throw Fail(text: "no-mail-access") }
    throw Fail(text: "Mail: \(err[NSAppleScript.errorMessage] as? String ?? "error \(code)")")
  }
  return r
}

func quoted(_ s: String) -> String {
  // Literal: the usual comparison treats a quote followed by a combining accent as another character and would miss it.
  "\"" + s.replacingOccurrences(of: "\\", with: "\\\\", options: .literal).replacingOccurrences(of: "\"", with: "\\\"", options: .literal) + "\""
}

func mailAccess(prompt: Bool) -> String {
  let target = NSAppleEventDescriptor(bundleIdentifier: "com.apple.mail")
  switch AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, prompt) {
  case noErr: return "allowed"
  case -1744: return "not-asked"
  case -600: return "mail-closed"
  default: return "denied"
  }
}

func mailRunning() -> Bool { !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.mail").isEmpty }

func startMail() {
  if mailRunning() { return }
  let c = NSWorkspace.OpenConfiguration()
  c.activates = false
  c.hides = true
  if let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.mail") {
    NSWorkspace.shared.openApplication(at: u, configuration: c)
    for _ in 0..<40 where !mailRunning() { Thread.sleep(forTimeInterval: 0.25) }
    Thread.sleep(forTimeInterval: 2)
  }
}

func mailAccounts() throws -> Any {
  let r = try script("""
  tell application "Mail"
    set out to {}
    repeat with a in accounts
      set end of out to {name of a, enabled of a}
    end repeat
    return out
  end tell
  """)
  return (r.numberOfItems > 0 ? Array(1...r.numberOfItems) : []).compactMap { i -> Obj? in
    guard let x = r.atIndex(i) else { return nil }
    return ["name": x.atIndex(1)?.stringValue ?? "", "enabled": x.atIndex(2)?.booleanValue ?? false]
  }
}

// How much each account holds, for the Settings page: an account with no inbox mail explains an empty list.
func mailBoxes() throws -> Any {
  let r = try script("""
  tell application "Mail"
    set out to {}
    repeat with a in accounts
      set n to -1
      set names to {}
      try
        set names to name of mailboxes of a
      end try
      repeat with b in {"INBOX", "Inbox"}
        try
          if n < 0 then set n to count of messages of mailbox b of a
        end try
      end repeat
      set filed to -1
      repeat with b in {"All Mail", "Archive"}
        try
          if filed < 0 then set filed to count of messages of mailbox b of a
        end try
      end repeat
      set AppleScript's text item delimiters to "|"
      set end of out to {name of a, n, names as text, filed}
    end repeat
    return out
  end tell
  """)
  return (r.numberOfItems > 0 ? Array(1...r.numberOfItems) : []).compactMap { i -> Obj? in
    guard let x = r.atIndex(i) else { return nil }
    return ["name": x.atIndex(1)?.stringValue ?? "", "inbox": Int(x.atIndex(2)?.int32Value ?? -1), "archive": Int(x.atIndex(4)?.int32Value ?? -1),
            "mailboxes": (x.atIndex(3)?.stringValue ?? "").split(separator: "|").prefix(40).map(String.init)]
  }
}

// Headers first; text only for the messages Marshal asks for, after it has dropped codes, resets and switched-off accounts.
// With archive on, mail he already filed is read too (Gmail keeps it in All Mail, iCloud in Archive); his own sent
// mail is left out.
func mailList(_ o: Obj) throws -> Any {
  let hours = min(max(o["hours"] as? Int ?? 24, 1), 24 * 14)
  let boxes = ["INBOX"] + ((o["archive"] as? Bool ?? false) ? ["All Mail", "Archive"] : [])
  let r = try script("""
  tell application "Mail"
    set cutoff to (current date) - \(hours) * hours
    set out to {}
    repeat with a in accounts
      if enabled of a then
        set mine to email addresses of a
        repeat with bn in {\(boxes.map(quoted).joined(separator: ", "))}
          try
            set n to 0
            repeat with m in (messages of mailbox (bn as text) of a whose date received > cutoff)
              try
                set s to sender of m
                set own to false
                repeat with e in mine
                  if s contains (e as text) then set own to true
                end repeat
                if not own then set end of out to {id of m, message id of m, s, subject of m, date received of m, read status of m, name of a, bn as text}
              end try
              set n to n + 1
              if n ≥ 200 then exit repeat
            end repeat
          end try
        end repeat
      end if
    end repeat
    return out
  end tell
  """)
  var seen = Set<String>()
  return (r.numberOfItems > 0 ? Array(1...r.numberOfItems) : []).compactMap { i -> Obj? in
    guard let x = r.atIndex(i) else { return nil }
    let mid = x.atIndex(2)?.stringValue ?? ""
    // All Mail holds the inbox copy too.
    guard seen.insert(mid).inserted else { return nil }
    return ["id": Int(x.atIndex(1)?.int32Value ?? 0), "messageId": mid,
            "from": x.atIndex(3)?.stringValue ?? "", "subject": x.atIndex(4)?.stringValue ?? "",
            "at": x.atIndex(5)?.dateValue.map { iso.string(from: $0) } ?? "", "read": x.atIndex(6)?.booleanValue ?? false,
            "account": x.atIndex(7)?.stringValue ?? "", "box": x.atIndex(8)?.stringValue ?? "INBOX"]
  }
}

// One message, named by its id and where it lives. Names are quoted, never pasted, into the script.
struct Ref { let id: Int; let spec: String }
func refs(_ o: Obj) -> [Ref] {
  (o["items"] as? [Obj] ?? []).prefix(60).compactMap { m in
    guard let id = m["id"] as? Int, id > 0, let account = str(m, "account", max: 200) else { return nil }
    let box = str(m, "box", max: 200) ?? "INBOX"
    return Ref(id: id, spec: "(first message of mailbox \(quoted(box)) of account \(quoted(account)) whose id is \(id))")
  }
}

func mailText(_ o: Obj) throws -> Any {
  let max = min(o["max"] as? Int ?? 4000, 20_000)
  var out: [Obj] = []
  for m in refs(o) {
    let r = try? script("tell application \"Mail\" to return content of \(m.spec)")
    if let t = r?.stringValue { out.append(["id": m.id, "text": String(t.prefix(max))]) }
  }
  return out
}

func mailOpen(_ o: Obj) throws -> Any {
  guard let m = refs(o).first else { throw Fail(text: "no message") }
  _ = try script("tell application \"Mail\"\nopen \(m.spec)\nactivate\nend tell")
  return ["ok": true]
}

func mailDraft(_ o: Obj) throws -> Any {
  guard let m = refs(o).first, let text = str(o, "text", max: 8000) else { throw Fail(text: "no message or text") }
  _ = try script("""
  tell application "Mail"
    set d to reply \(m.spec) with opening window
    delay 1
    set content of d to \(quoted(text)) & return & return & (content of d)
    activate
  end tell
  """)
  return ["ok": true]
}

// ---------- one command, one answer ----------

func handle(_ cmd: String, _ o: Obj) async throws -> Any {
  if cmd.hasPrefix("mail-") { startMail() }
  switch cmd {
  case "status": return ["calendar": access(.event), "reminders": access(.reminder), "mail": mailAccess(prompt: false)]
  case "grant":
    NSApp.activate(ignoringOtherApps: true)
    startMail()
    let c = await ask(.event)
    let r = await ask(.reminder)
    return ["calendar": c, "reminders": r, "mail": mailAccess(prompt: true)]
  case "calendars":
    return ["events": access(.event) == "allowed" ? store.calendars(for: .event).map { ["name": $0.title, "writable": $0.allowsContentModifications] } : [],
            "reminders": access(.reminder) == "allowed" ? store.calendars(for: .reminder).map { ["name": $0.title, "writable": $0.allowsContentModifications] } : [],
            "defaultCalendar": store.defaultCalendarForNewEvents?.title ?? "", "defaultList": store.defaultCalendarForNewReminders()?.title ?? ""]
  case "events": return try events(o)
  case "add-event": return try addEvent(o)
  case "update-event": return try updateEvent(o)
  case "remove-event": return try removeEvent(o)
  case "reminders":
    guard let d = try await reminders() as? Data else { return [] }
    return try JSONSerialization.jsonObject(with: d)
  case "add-reminder": return try addReminder(o)
  case "complete-reminder":
    let r = try reminder(o)
    r.isCompleted = o["completed"] as? Bool ?? true
    try store.save(r, commit: true)
    return reminderJson(r)
  case "remove-reminder":
    try need(.reminder)
    guard let id = str(o, "id"), let r = store.calendarItem(withIdentifier: id) as? EKReminder else { return ["gone": true] }
    try store.remove(r, commit: true)
    return ["removed": true]
  case "mail-accounts": return try mailAccounts()
  case "mail-boxes": return try mailBoxes()
  case "mail-list": return try mailList(o)
  case "mail-text": return try mailText(o)
  case "mail-open": return try mailOpen(o)
  case "mail-draft": return try mailDraft(o)
  default: throw Fail(text: "unknown command")
  }
}

guard args.count == 4 else {
  FileHandle.standardError.write(Data("usage: Marshal Helper <command> <input.json> <output.json>\n".utf8))
  exit(64)
}
// It reads and writes only in Marshal's own helper folder beside the app, so it cannot be pointed at any other file.
func inside(_ path: String) -> Bool {
  let dir = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("helper").resolvingSymlinksInPath().path
  let u = URL(fileURLWithPath: path)
  return u.deletingLastPathComponent().resolvingSymlinksInPath().path == dir
    && u.lastPathComponent.range(of: "^[0-9a-f]{12}\\.(in|out)\\.json$", options: .regularExpression) != nil
}
guard inside(args[2]), inside(args[3]) else {
  FileHandle.standardError.write(Data("Marshal Helper only works in its own folder\n".utf8))
  exit(64)
}
let app = NSApplication.shared
app.setActivationPolicy(args[1] == "grant" ? .regular : .accessory)
Task { @MainActor in
  do { writeOutput(["ok": true, "value": try await handle(args[1], readInput(args[2]))], to: args[3]) }
  catch { writeOutput(["ok": false, "error": (error as? Fail)?.text ?? error.localizedDescription], to: args[3]) }
  exit(0)
}
app.run()
