import React, { useState } from "react";

type AnyRecord = Record<string, any>;

type CalendarCardProps = {
  event?: AnyRecord;
  calendarEvent?: AnyRecord;
  events?: AnyRecord[];
  date?: string | Date;
  title?: string;
  description?: string;
  className?: string;
  onClick?: (event: AnyRecord) => void;
  [key: string]: any;
};

function formatDate(value: any): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function eventTitle(item: AnyRecord): string {
  return String(item?.title ?? item?.name ?? item?.event_title ?? "Academic event");
}

function eventDate(item: AnyRecord): any {
  return item?.date ?? item?.event_date ?? item?.starts_at ?? item?.start_date ?? item?.start;
}

function eventDescription(item: AnyRecord): string {
  return String(item?.description ?? item?.details ?? item?.notes ?? "");
}

function eventTime(item: AnyRecord): string {
  const start = item?.start_time ?? item?.time ?? item?.starts_at;
  const end = item?.end_time ?? item?.ends_at;
  if (!start) return "";
  const clean = (value: any) => {
    const text = String(value);
    if (text.includes("T")) {
      const parsed = new Date(text);
      return Number.isNaN(parsed.getTime())
        ? text
        : parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return text;
  };
  return end ? `${clean(start)} – ${clean(end)}` : clean(start);
}

export function CalendarCard(props: CalendarCardProps) {
  const items: AnyRecord[] = Array.isArray(props.events)
    ? props.events
    : [props.event ?? props.calendarEvent ?? props].filter(Boolean);

  if (!items.length) {
    return (
      <section className={props.className ?? ""} style={cardStyle}>
        <strong>{props.title ?? "Academic calendar"}</strong>
        <p style={mutedStyle}>No calendar events have been added yet.</p>
      </section>
    );
  }

  return (
    <section className={props.className ?? ""} style={cardStyle}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <strong>{props.title ?? "Academic calendar"}</strong>
        <span style={pillStyle}>{items.length} {items.length === 1 ? "event" : "events"}</span>
      </div>
      <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
        {items.map((item, index) => {
          const date = eventDate(item);
          const status = String(item?.status ?? "").replaceAll("_", " ");
          return (
            <button
              key={String(item?.id ?? item?.event_id ?? index)}
              type="button"
              onClick={() => props.onClick?.(item)}
              style={eventStyle}
            >
              <span style={dateBadgeStyle}>
                {date ? formatDate(date) : "Date to be confirmed"}
              </span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ display: "block", fontWeight: 650, color: "#172033" }}>
                  {eventTitle(item)}
                </span>
                {eventDescription(item) && (
                  <span style={{ display: "block", color: "#64748b", fontSize: 13, marginTop: 3 }}>
                    {eventDescription(item)}
                  </span>
                )}
                {eventTime(item) && (
                  <span style={{ display: "block", color: "#475569", fontSize: 12, marginTop: 5 }}>
                    {eventTime(item)}
                  </span>
                )}
              </span>
              {status && <span style={pillStyle}>{status}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

type AdminCalendarTabProps = {
  events?: AnyRecord[];
  calendarEvents?: AnyRecord[];
  onCreate?: (event: AnyRecord) => void | Promise<void>;
  onAddEvent?: (event: AnyRecord) => void | Promise<void>;
  onSave?: (event: AnyRecord) => void | Promise<void>;
  onSubmit?: (event: AnyRecord) => void | Promise<void>;
  onDelete?: (event: AnyRecord) => void | Promise<void>;
  onRefresh?: () => void;
  loading?: boolean;
  [key: string]: any;
};

export function AdminCalendarTab(props: AdminCalendarTabProps) {
  const sourceEvents = props.events ?? props.calendarEvents ?? [];
  const events = Array.isArray(sourceEvents) ? sourceEvents : [];
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("academic");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || !date) {
      setMessage("Enter an event title and date.");
      return;
    }
    const payload = {
      title: title.trim(),
      date,
      event_date: date,
      start_time: startTime || null,
      end_time: endTime || null,
      description: description.trim(),
      category,
      status: "published",
    };
    const handler = props.onCreate ?? props.onAddEvent ?? props.onSave ?? props.onSubmit;
    if (!handler) {
      setMessage("The calendar form is ready, but no save handler was supplied by the parent page.");
      return;
    }
    try {
      setSaving(true);
      await handler(payload);
      setTitle("");
      setDate("");
      setStartTime("");
      setEndTime("");
      setDescription("");
      setMessage("Calendar event submitted.");
    } catch (error: any) {
      setMessage(error?.message ?? "Could not save the calendar event.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <section style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, color: "#172033" }}>Manage academic calendar</h3>
            <p style={mutedStyle}>Add important academic dates and student activities.</p>
          </div>
          {props.onRefresh && (
            <button type="button" onClick={props.onRefresh} style={secondaryButtonStyle}>Refresh</button>
          )}
        </div>
        <form onSubmit={submit} style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <label style={labelStyle}>
            Event title *
            <input value={title} onChange={e => setTitle(e.target.value)} required maxLength={160}
              placeholder="e.g. Semester examinations begin" style={inputStyle} />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
            <label style={labelStyle}>
              Date *
              <input type="date" value={date} onChange={e => setDate(e.target.value)} required style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Category
              <select value={category} onChange={e => setCategory(e.target.value)} style={inputStyle}>
                <option value="academic">Academic</option>
                <option value="examination">Examination</option>
                <option value="registration">Registration</option>
                <option value="event">Student event</option>
                <option value="deadline">Deadline</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label style={labelStyle}>
              Start time
              <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              End time
              <input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} style={inputStyle} />
            </label>
          </div>
          <label style={labelStyle}>
            Description
            <textarea value={description} onChange={e => setDescription(e.target.value)}
              rows={3} maxLength={2000} placeholder="Add useful details for students..." style={{ ...inputStyle, resize: "vertical" }} />
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button type="submit" disabled={saving || props.loading} style={primaryButtonStyle}>
              {saving || props.loading ? "Saving…" : "Add calendar event"}
            </button>
            {message && <span role="status" style={{ color: "#475569", fontSize: 13 }}>{message}</span>}
          </div>
        </form>
      </section>

      <section style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>Existing calendar events</strong>
          <span style={pillStyle}>{events.length}</span>
        </div>
        {events.length ? (
          <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
            {events.map((item, index) => (
              <div key={String(item?.id ?? item?.event_id ?? index)} style={eventStyle}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: "block", color: "#172033" }}>{eventTitle(item)}</strong>
                  <span style={{ display: "block", color: "#64748b", fontSize: 12, marginTop: 3 }}>
                    {formatDate(eventDate(item))}{eventTime(item) ? ` · ${eventTime(item)}` : ""}
                  </span>
                  {eventDescription(item) && <span style={{ display: "block", color: "#64748b", fontSize: 13, marginTop: 4 }}>{eventDescription(item)}</span>}
                </span>
                {props.onDelete && (
                  <button type="button" onClick={() => props.onDelete?.(item)} style={dangerButtonStyle}>Delete</button>
                )}
              </div>
            ))}
          </div>
        ) : <p style={mutedStyle}>No events are available yet.</p>}
      </section>
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16,
  boxShadow: "0 1px 2px rgba(15,23,42,.04)",
};
const mutedStyle: React.CSSProperties = { color: "#64748b", fontSize: 13, margin: "6px 0 0" };
const pillStyle: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", borderRadius: 999, padding: "4px 9px",
  background: "#f1f5f9", color: "#475569", fontSize: 11, textTransform: "capitalize",
};
const eventStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left",
  border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, background: "#fff",
  color: "#172033", font: "inherit",
};
const dateBadgeStyle: React.CSSProperties = {
  flex: "0 0 112px", color: "#475569", fontSize: 12, fontWeight: 600,
};
const labelStyle: React.CSSProperties = { display: "grid", gap: 6, color: "#334155", fontSize: 13, fontWeight: 600 };
const inputStyle: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", border: "1px solid #cbd5e1", borderRadius: 8,
  padding: "10px 11px", color: "#172033", background: "#fff", font: "inherit", fontWeight: 400,
};
const primaryButtonStyle: React.CSSProperties = {
  border: 0, borderRadius: 8, padding: "10px 14px", color: "#fff", background: "#2563eb",
  fontWeight: 650, cursor: "pointer",
};
const secondaryButtonStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1", borderRadius: 8, padding: "8px 12px", background: "#fff",
  color: "#334155", cursor: "pointer",
};
const dangerButtonStyle: React.CSSProperties = {
  border: "1px solid #fecaca", borderRadius: 8, padding: "7px 10px", background: "#fff7f7",
  color: "#b91c1c", cursor: "pointer",
};
