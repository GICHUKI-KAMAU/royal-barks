import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Field } from "../../components/common/Field";
import { api, apiUrl } from "../../services/apiClient";
import type { AuthenticatedUser } from "../../types";
import type { ChamaBoard, ChamaCycle, ChamaCycleSummary, ChamaPayout } from "./types";
import {
  formatKenyanDate as dateKE,
  formatKes as kes,
  formatOrdinalLongDate,
  todayInNairobi,
} from "../../utils/format";

interface CycleFormState {
  name: string;
  first_payout_date: string;
  opt_in_deadline: string;
  monthly_amount_per_seat: string;
}

type CycleField = keyof CycleFormState;

interface PayoutFormState {
  actual_date: string;
  transaction_id: string;
}

export function ChamaManagement({ user }: { user: AuthenticatedUser }) {
  const [today, setToday] = useState(todayInNairobi);
  const [cycles, setCycles] = useState<ChamaCycleSummary[]>([]),
    [selected, setSelected] = useState(""),
    [cycle, setCycle] = useState<ChamaCycle | null>(null),
    [board, setBoard] = useState<ChamaBoard | null>(null),
    [payouts, setPayouts] = useState<ChamaPayout[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [seats, setSeats] = useState("1"),
    [confirmed, setConfirmed] = useState(false),
    [payoutTarget, setPayoutTarget] = useState<ChamaPayout | null>(null),
    [confirmDraftDelete, setConfirmDraftDelete] = useState(false),
    [payoutForm, setPayoutForm] = useState<PayoutFormState>({
      actual_date: today,
      transaction_id: "",
    }),
    [form, setForm] = useState<CycleFormState>({
      name: "",
      first_payout_date: "",
      opt_in_deadline: "",
      monthly_amount_per_seat: "",
    }),
    [fieldErrors, setFieldErrors] = useState<Partial<Record<CycleField, string>>>({});
  const coordinator = user.roles.some((role) => ["CHAMA_COORDINATOR", "ADMIN"].includes(role)),
    linkedMember = Boolean(user.member?.id);
  const canViewPayoutDetails = user.roles.some((role) =>
    ["TREASURER", "CHAMA_COORDINATOR", "ADMIN"].includes(role),
  );
  const currentPayout =
    payouts.find((payout) => payout.expected_date >= today && payout.status !== "PAID") || null;
  const publishedResults = Boolean(
    cycle && ["RESULTS_REVEALED", "PAYOUTS_IN_PROGRESS", "COMPLETED"].includes(cycle.state),
  );
  const payoutByCard = new Map(
    payouts.map((payout) => [payout.official_card_number, payout] as const),
  );
  const displayCards = board
    ? publishedResults
      ? [...board.cards].sort(
          (left, right) => (left.official_number || 0) - (right.official_number || 0),
        )
      : board.cards
    : [];
  const [correctionFor, setCorrectionFor] = useState<ChamaBoard["cards"][number] | null>(null);
  const refresh = useCallback(
    async (id = selected) => {
      setLoading(true);
      setError("");
      try {
        const all = await api<ChamaCycleSummary[]>("/chama/cycles");
        setCycles(all);
        const cycleId = id || all[0]?.id || "";
        setSelected(cycleId);
        if (cycleId) {
          const info = await api<ChamaCycle>(`/chama/cycles/${cycleId}`);
          setCycle(info);
          if (
            [
              "CARD_PICKING_OPEN",
              "CARD_PICKING_CLOSED",
              "RESULTS_REVEALED",
              "PAYOUTS_IN_PROGRESS",
              "COMPLETED",
            ].includes(info.state)
          ) {
            try {
              setBoard(await api<ChamaBoard>(`/chama/cycles/${cycleId}/board`));
            } catch {
              setBoard(null);
            }
          } else setBoard(null);
          if (["RESULTS_REVEALED", "PAYOUTS_IN_PROGRESS", "COMPLETED"].includes(info.state)) {
            try {
              setPayouts(await api<ChamaPayout[]>(`/chama/cycles/${cycleId}/payouts`));
            } catch {
              setPayouts([]);
            }
          } else setPayouts([]);
        } else {
          setCycle(null);
          setBoard(null);
          setPayouts([]);
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [selected],
  );
  useEffect(() => {
    refresh("");
  }, [refresh]);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayInNairobi()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!selected) return;
    const es = new EventSource(apiUrl(`/chama/cycles/${selected}/events`), {
      withCredentials: true,
    });
    const update = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        setBoard(data);
        void (async () => {
          try {
            const info = await api<ChamaCycle>(`/chama/cycles/${selected}`);
            setCycle(info);
            if (["RESULTS_REVEALED", "PAYOUTS_IN_PROGRESS", "COMPLETED"].includes(info.state)) {
              setPayouts(await api<ChamaPayout[]>(`/chama/cycles/${selected}/payouts`));
            }
          } catch (requestError) {
            setError((requestError as Error).message);
          }
        })();
      } catch {
        // Ignore malformed or stale server-sent events; the next event refreshes the board.
      }
    };
    es.addEventListener("ready", update as EventListener);
    es.addEventListener("update", update as EventListener);
    return () => es.close();
  }, [selected, cycle?.state]);
  const act = async (path: string, body: unknown, success: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      setMessage(success);
      await refresh(selected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const errors: Partial<Record<CycleField, string>> = {};
    if (!form.name.trim()) errors.name = "Enter a cycle name.";
    if (!form.first_payout_date) errors.first_payout_date = "Choose the first payout date.";
    if (!form.opt_in_deadline) errors.opt_in_deadline = "Choose the opt-in deadline.";
    if (
      !Number.isFinite(Number(form.monthly_amount_per_seat)) ||
      Number(form.monthly_amount_per_seat) <= 0
    ) {
      errors.monthly_amount_per_seat = "Enter a positive monthly contribution per seat.";
    }

    if (
      !errors.first_payout_date &&
      !errors.opt_in_deadline &&
      form.opt_in_deadline >= form.first_payout_date
    ) {
      errors.opt_in_deadline = "Choose a date before the first payout.";
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setMessage("");
      setError(
        `Please complete or correct: ${Object.keys(errors)
          .map((key) =>
            key === "first_payout_date"
              ? "First payout date"
              : key === "opt_in_deadline"
                ? "Opt-in deadline"
                : key === "monthly_amount_per_seat"
                  ? "Monthly contribution per seat"
                  : "Cycle name",
          )
          .join(", ")}.`,
      );
      return;
    }

    await act(
      "/chama/cycles",
      { ...form, monthly_amount_per_seat: Number(form.monthly_amount_per_seat) },
      "Cycle created.",
    );
    setFieldErrors({});
  };
  const transition = async (to_state: string) => {
    if (!cycle) return;
    if (
      to_state === "CANCELLED" &&
      !window.confirm("Cancel this cycle? Participants and picks will remain in the audit history.")
    )
      return;
    await act(
      `/chama/cycles/${cycle.id}/transition`,
      {
        to_state,
        ...(to_state === "OPT_IN_OPEN"
          ? { monthly_amount_per_seat: Number(cycle.monthly_amount_per_seat) }
          : {}),
      },
      `Cycle moved to ${to_state.replaceAll("_", " ")}.`,
    );
  };
  const optIn = async () => {
    if (!cycle) return;
    await act(
      `/chama/cycles/${cycle.id}/opt-in`,
      { seats: Number(seats), confirmed },
      "Your Chama seat commitment is saved.",
    );
    setConfirmed(false);
  };
  const pick = async (card_id: string) => {
    if (!cycle) return;
    await act(
      `/chama/cycles/${cycle.id}/pick`,
      { card_id, idempotency_key: crypto.randomUUID() },
      "Card selection confirmed.",
    );
  };
  const correct = async (new_card_id: string) => {
    if (!cycle || !correctionFor) return;
    await act(
      `/chama/cycles/${cycle.id}/selections/${correctionFor.selection_id}/correct`,
      { new_card_id },
      "Card correction recorded and visible to participants.",
    );
    setCorrectionFor(null);
  };
  const payout = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!payoutTarget) return;
    await act(
      `/chama/payouts/${payoutTarget.id}`,
      {
        status: "PAID",
        actual_date: payoutForm.actual_date,
        transaction_id: payoutForm.transaction_id,
      },
      "Payout recorded.",
    );
    setPayoutTarget(null);
  };
  const deleteDraft = async () => {
    if (!cycle) return;

    setBusy(true);
    setError("");
    setMessage("");

    try {
      await api(`/chama/cycles/${cycle.id}`, { method: "DELETE" });
      setConfirmDraftDelete(false);
      setCycle(null);
      setMessage("Draft cycle deleted.");
      await refresh("");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, key: CycleField, type = "text") => (
    <label className={`field ${fieldErrors[key] ? "invalid" : ""}`}>
      <span>{label}</span>
      <input
        type={type}
        min={type === "number" ? "0.01" : undefined}
        step={type === "number" ? "0.01" : undefined}
        value={form[key]}
        aria-invalid={Boolean(fieldErrors[key])}
        aria-describedby={fieldErrors[key] ? `${key}-error` : undefined}
        onChange={(event) => {
          setForm({ ...form, [key]: event.target.value });
          setFieldErrors({ ...fieldErrors, [key]: undefined });
          setError("");
        }}
      />
      {fieldErrors[key] && (
        <span className="field-error" id={`${key}-error`}>
          {fieldErrors[key]}
        </span>
      )}
    </label>
  );
  const stageActions: Record<string, Array<[string, string]>> = {
    DRAFT: [["OPT_IN_OPEN", "Open opt-in"]],
    OPT_IN_OPEN: [["OPT_IN_CLOSED", "Close opt-in"]],
    OPT_IN_CLOSED: [["OPT_IN_OPEN", "Reopen opt-in"]],
    RESULTS_REVEALED: [["PAYOUTS_IN_PROGRESS", "Begin payouts"]],
    PAYOUTS_IN_PROGRESS: [["COMPLETED", "Complete cycle"]],
  };
  if (loading && !cycles.length) return <div className="loading">Loading Chama cycles…</div>;
  return (
    <div className="chama-workspace">
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {message && <div className="notice">{message}</div>}
      <div className="chama-top">
        <label className="field">
          <span>CHAMA CYCLE</span>
          <select value={selected} onChange={(e) => refresh(e.target.value)}>
            <option value="">Choose cycle</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.state.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        {coordinator && (
          <button className="btn" onClick={() => setCycle(null)}>
            Create cycle
          </button>
        )}
      </div>
      {!cycle && coordinator && (
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Set up a Chama cycle</h2>
              <p>
                Chama contributions and payouts are tracked separately from Royal Barks finances.
              </p>
            </div>
          </div>
          <form className="form-grid invite-form" onSubmit={create} noValidate>
            {field("CYCLE NAME", "name")}
            {field("FIRST PAYOUT DATE", "first_payout_date", "date")}
            {field("OPT-IN DEADLINE", "opt_in_deadline", "date")}
            {field("MONTHLY CONTRIBUTION PER SEAT (KSH)", "monthly_amount_per_seat", "number")}
            <div className="notice wide">
              Expected start is the first payout date. One seat is one monthly payout; the cycle
              length and end date are calculated from the confirmed seats when opt-in closes.
              Minimum seats per participant is fixed at one. Creating the cycle opens opt-in with
              this contribution amount.
            </div>
            <div className="invite-action">
              <button className="btn primary" disabled={busy}>
                Create cycle and open opt-in
              </button>
            </div>
          </form>
        </article>
      )}
      {cycle && (
        <>
          <article className="panel chama-cycle">
            <div className="panel-heading">
              <div>
                <span className="pill neutral">{cycle.state.replaceAll("_", " ")}</span>
                <h2>{cycle.name}</h2>
              </div>
              {coordinator && (
                <div className="heading-actions">
                  {cycle.state === "DRAFT" && (
                    <button
                      className="btn danger-button"
                      onClick={() => setConfirmDraftDelete(true)}
                    >
                      Delete draft
                    </button>
                  )}
                  {cycle.state === "OPT_IN_CLOSED" && (
                    <button
                      className="btn primary"
                      disabled={busy || (cycle.participant_count || 0) === 0}
                      onClick={() => transition("CARD_PICKING_OPEN")}
                    >
                      Open card picking
                    </button>
                  )}
                  <button className="btn" onClick={() => refresh(cycle.id)}>
                    Refresh
                  </button>
                </div>
              )}
            </div>
            <div className="chama-stats">
              <div>
                <span>Per seat · per month</span>
                <b>
                  {cycle.monthly_amount_per_seat
                    ? kes(cycle.monthly_amount_per_seat)
                    : "Set when opening opt-in"}
                </b>
              </div>
              <div>
                <span>Cycle</span>
                <b>
                  {cycle.expected_end_date
                    ? `${dateKE(cycle.expected_start_date)} — ${dateKE(cycle.expected_end_date)}`
                    : `${dateKE(cycle.expected_start_date)} — End date set after opt-in closes`}
                </b>
              </div>
              <div>
                <span>First payout</span>
                <b>{dateKE(cycle.first_payout_date)}</b>
              </div>
              <div>
                <span>Cycle length</span>
                <b>
                  {cycle.duration_months
                    ? `${cycle.duration_months} month${cycle.duration_months === 1 ? "" : "s"}`
                    : "Set after opt-in closes"}
                </b>
              </div>
            </div>
            {cycle.state === "OPT_IN_OPEN" && cycle.own_registration && (
              <div className="notice">
                Your current registration: {cycle.own_registration.requested_seats} seat(s).
              </div>
            )}
            {coordinator && cycle.state === "OPT_IN_OPEN" && (
              <div className="notice">
                Coordinator view: {cycle.participant_count || 0} registered members. Participant
                names and seat counts are restricted to coordinators until opt-in closes.
              </div>
            )}
          </article>
          {board && (
            <article className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Live card board</h2>
                  <p>
                    {board.remaining_cards} face-down · {board.selected_count} revealed ·{" "}
                    {board.total_cards} total
                  </p>
                </div>
                <span className="pill neutral">
                  {board.own.picked}/{board.own.seats} of your picks
                </span>
              </div>
              {cycle.state === "CARD_PICKING_OPEN" && (
                <div className="notice">
                  After the final confirmed seat picks, card picking closes and the sorted payout
                  schedule is published automatically.
                </div>
              )}
              {correctionFor && (
                <div className="notice">
                  Choose a replacement card for {correctionFor.selected_by} · card{" "}
                  {correctionFor.official_number}.{" "}
                  <button className="link-button" onClick={() => setCorrectionFor(null)}>
                    Cancel correction
                  </button>
                </div>
              )}
              <div className="card-board">
                {displayCards.map((card) => {
                  const payoutPosition = card.official_number
                    ? payoutByCard.get(card.official_number)
                    : undefined;
                  const isCurrentPayout = payoutPosition?.id === currentPayout?.id;
                  const isOverdue = Boolean(
                    payoutPosition &&
                    payoutPosition.status !== "PAID" &&
                    (payoutPosition.expected_date < today || payoutPosition.status === "DELAYED"),
                  );
                  const isPaidEarly = Boolean(
                    payoutPosition?.status === "PAID" &&
                    payoutPosition.actual_date &&
                    payoutPosition.actual_date < payoutPosition.expected_date,
                  );
                  const canRecordPayout = Boolean(
                    coordinator &&
                    publishedResults &&
                    payoutPosition &&
                    payoutPosition.status !== "PAID" &&
                    (isCurrentPayout || isOverdue),
                  );

                  return (
                    <div className="card-wrap" key={card.card_id}>
                      <button
                        className={`draw-card ${card.selected ? "revealed" : ""} ${payoutPosition ? "payout-card" : ""} ${isCurrentPayout ? "payout-card-current" : ""} ${isOverdue ? "payout-card-overdue" : ""} ${isPaidEarly ? "payout-card-paid-early" : ""}`}
                        disabled={
                          busy ||
                          (publishedResults
                            ? !canRecordPayout || payoutPosition?.status === "PAID"
                            : correctionFor
                              ? card.card_id === correctionFor.card_id
                              : card.selected ||
                                !board.own.remaining ||
                                cycle.state !== "CARD_PICKING_OPEN")
                        }
                        onClick={() => {
                          if (publishedResults && payoutPosition) {
                            setPayoutTarget(payoutPosition);
                            setPayoutForm({ actual_date: today, transaction_id: "" });
                            return;
                          }

                          if (correctionFor) {
                            correct(card.card_id);
                            return;
                          }

                          pick(card.card_id);
                        }}
                      >
                        {card.selected ? (
                          <>
                            <b>{card.official_number}</b>
                            {isCurrentPayout && (
                              <span className="current-card-label">CURRENT TURN</span>
                            )}
                            <span>{card.selected_by}</span>
                          </>
                        ) : (
                          <>
                            <b>?</b>
                            <span>
                              {correctionFor
                                ? "Use as replacement"
                                : board.own.remaining && cycle.state === "CARD_PICKING_OPEN"
                                  ? "Pick card"
                                  : "Face down"}
                            </span>
                          </>
                        )}
                        {payoutPosition && (
                          <span className="payout-card-details">
                            <strong>{formatOrdinalLongDate(payoutPosition.expected_date)}</strong>
                            {isPaidEarly ? (
                              <span>PAID EARLY</span>
                            ) : (
                              !(isCurrentPayout && payoutPosition.status === "UPCOMING") && (
                                <span>{payoutPosition.status}</span>
                              )
                            )}
                            {canViewPayoutDetails && (
                              <>
                                <span>{kes(payoutPosition.amount_due)}</span>
                                {payoutPosition.actual_date && (
                                  <span>
                                    Paid {formatOrdinalLongDate(payoutPosition.actual_date)}
                                  </span>
                                )}
                                {payoutPosition.reference_number && (
                                  <span>Transaction ID: {payoutPosition.reference_number}</span>
                                )}
                                {canRecordPayout && payoutPosition.status !== "PAID" && (
                                  <span>Tap to record payout</span>
                                )}
                              </>
                            )}
                          </span>
                        )}
                      </button>
                      {user.roles.includes("ADMIN") && card.selected && (
                        <button
                          className="row-link correction-link"
                          onClick={() => setCorrectionFor(card)}
                        >
                          Correct selection
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {(board.corrections?.length || 0) > 0 && (
                <div className="notice">
                  Audited card corrections:{" "}
                  {(board.corrections || [])
                    .map(
                      (correction) =>
                        `card ${correction.previous_card_number} → ${correction.replacement_card_number} (${correction.reason})`,
                    )
                    .join(" · ")}
                </div>
              )}
            </article>
          )}
          {coordinator && cycle.state === "DRAFT" && (
            <article className="panel chama-control">
              <p>
                Open opt-in with a monthly contribution of{" "}
                <b>{kes(Number(cycle.monthly_amount_per_seat || 0))}</b> per seat.
              </p>
              <button
                className="btn primary"
                disabled={busy || !Number(cycle.monthly_amount_per_seat)}
                onClick={() => transition("OPT_IN_OPEN")}
              >
                Open opt-in
              </button>
            </article>
          )}
          {cycle.state === "OPT_IN_OPEN" && linkedMember && (
            <article className="panel chama-control">
              <h3>Choose your seats</h3>
              <p>
                Monthly contribution per seat:{" "}
                <b>{kes(Number(cycle.monthly_amount_per_seat || 0))}</b>
              </p>
              <label className="field">
                <span>NUMBER OF SEATS</span>
                <input
                  type="number"
                  min={cycle.min_seats}
                  max={cycle.max_seats}
                  step="1"
                  value={seats}
                  onChange={(e) => setSeats(e.target.value)}
                />
              </label>
              <div className="commitment">
                Your monthly commitment{" "}
                <b>{kes(Number(cycle.monthly_amount_per_seat) * Number(seats || 0))}</b>
              </div>
              <label className="confirm-line">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>I confirm this monthly commitment and seat count.</span>
              </label>
              <button className="btn primary" disabled={busy || !confirmed} onClick={optIn}>
                Confirm seats
              </button>
            </article>
          )}
          {(cycle.participants?.length || 0) > 0 && (
            <article className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <h2>Confirmed participants</h2>
                  <p>Seat counts frozen when opt-in closed.</p>
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>MEMBER</th>
                      <th>SEATS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(cycle.participants || []).map((participant) => (
                      <tr key={participant.id}>
                        <td>{participant.member_name}</td>
                        <td>{participant.seats}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          )}
          {coordinator && (
            <div className="chama-controls">
              {(stageActions[cycle.state] || []).map(([to, label]) => (
                <div className="chama-control" key={to}>
                  {to === "OPT_IN_OPEN" &&
                    cycle.state === "OPT_IN_CLOSED" &&
                    cycle.participant_count === 0 && (
                      <p>
                        No participants registered. Reopen the opt-in period with an optional new
                        deadline.
                      </p>
                    )}
                  {to === "RESULTS_REVEALED" && (
                    <p>Publish payout order by official card number from 1 to N.</p>
                  )}
                  {to === "PAYOUTS_IN_PROGRESS" && (
                    <p>Start tracking payouts in the published order.</p>
                  )}
                  {to === "COMPLETED" && (
                    <p>Complete after every scheduled payout is recorded as paid.</p>
                  )}
                  {to === "OPT_IN_OPEN" && cycle.state === "OPT_IN_CLOSED" && (
                    <label className="field">
                      <span>NEW OPT-IN DEADLINE</span>
                      <input
                        type="date"
                        value={form.opt_in_deadline}
                        onChange={(e) => setForm({ ...form, opt_in_deadline: e.target.value })}
                      />
                    </label>
                  )}
                  <button
                    className="btn primary"
                    disabled={
                      busy ||
                      (to === "OPT_IN_OPEN" &&
                        cycle.state === "OPT_IN_CLOSED" &&
                        (cycle.participant_count || 0) > 0)
                    }
                    onClick={() => transition(to)}
                  >
                    {label}
                  </button>
                </div>
              ))}
              {!["COMPLETED", "CANCELLED"].includes(cycle.state) && (
                <div className="chama-control">
                  <button
                    className="btn danger-button"
                    disabled={busy}
                    onClick={() => transition("CANCELLED")}
                  >
                    Cancel cycle
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {payoutTarget && (
        <div className="overlay">
          <form className="dialog" onSubmit={payout}>
            <button type="button" className="close" onClick={() => setPayoutTarget(null)}>
              ×
            </button>
            <h2>Record payout · position {payoutTarget.official_card_number}</h2>
            <p className="dialog-sub">
              {payoutTarget.member_name} · {formatOrdinalLongDate(payoutTarget.expected_date)}
            </p>
            <div className="form-grid">
              <Field label="ACTUAL PAYOUT DATE">
                <input
                  type="date"
                  required
                  value={payoutForm.actual_date}
                  onChange={(e) => setPayoutForm({ ...payoutForm, actual_date: e.target.value })}
                />
              </Field>
              <Field label="AMOUNT (KSH)">
                <input readOnly value={kes(payoutTarget.amount_due)} />
              </Field>
              <Field label="TRANSACTION ID">
                <input
                  required
                  value={payoutForm.transaction_id}
                  onChange={(e) => setPayoutForm({ ...payoutForm, transaction_id: e.target.value })}
                />
              </Field>
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => setPayoutTarget(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy}>
                Confirm payout
              </button>
            </div>
          </form>
        </div>
      )}
      {confirmDraftDelete && cycle && (
        <div className="overlay">
          <section className="dialog" role="alertdialog" aria-labelledby="delete-draft-title">
            <h2 id="delete-draft-title">Delete this draft cycle?</h2>
            <p className="dialog-sub">
              “{cycle.name}” will be removed from the cycle list. The audit record will be retained.
              Only drafts without participants or cards can be deleted.
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setConfirmDraftDelete(false)}
              >
                Keep draft
              </button>
              <button
                type="button"
                className="btn danger-button"
                disabled={busy}
                onClick={deleteDraft}
              >
                {busy ? "Deleting…" : "Delete draft"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
