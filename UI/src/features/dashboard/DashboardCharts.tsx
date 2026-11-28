import type { DashboardSummary, LedgerEntry, Member } from "../../types";
import { getCategoryLabel } from "../../utils/categories";
import { formatKes } from "../../utils/format";

interface DashboardChartsProps {
  summary: DashboardSummary | null;
  members: Member[];
  ledger: LedgerEntry[];
  financeAccess: boolean;
  personalAccess: boolean;
}

interface MonthPoint {
  key: string;
  label: string;
  payments: number;
  obligations: number;
}

interface AmountPoint {
  label: string;
  value: number;
}

const colors = ["#175f42", "#b99a54", "#65758b", "#77a58a", "#c57c52"];

export function DashboardCharts({
  summary,
  members,
  ledger,
  financeAccess,
  personalAccess,
}: DashboardChartsProps) {
  const monthlyActivity = buildMonthlyActivity(ledger);
  const paymentCategories = buildPaymentCategories(ledger);
  const memberBalances = buildMemberBalances(members);

  return (
    <section className="dashboard-chart-layout" aria-label="Group charts and trends">
      <MembershipChart summary={summary} />
      <MonthlyActivityChart
        points={monthlyActivity}
        financeAccess={financeAccess}
        personalAccess={personalAccess}
      />
      <AmountChart
        title={financeAccess ? "Payment mix" : personalAccess ? "Your payment mix" : "Payment mix"}
        description="Recorded ledger payments by category"
        points={paymentCategories}
        emptyMessage={
          financeAccess
            ? "Payment categories will appear as transactions are recorded."
            : personalAccess
              ? "Your recorded payments will appear here."
              : "Financial activity is restricted to the treasurer and each member’s own records."
        }
      />
      <AmountChart
        title={financeAccess ? "Highest member balances" : "Your current balance"}
        description="Estimated amount currently due"
        points={memberBalances}
        emptyMessage={
          financeAccess
            ? "No current balances to display."
            : personalAccess
              ? "Your balance is currently clear."
              : "Member balance details are available to the treasurer."
        }
      />
    </section>
  );
}

function MembershipChart({ summary }: { summary: DashboardSummary | null }) {
  const entries = [
    { label: "Active", value: summary?.members.active || 0, color: colors[0] },
    { label: "Dormant", value: summary?.members.dormant || 0, color: colors[1] },
    { label: "Status to confirm", value: summary?.members.confirm || 0, color: colors[2] },
  ];
  const total = summary?.members.total || 0;
  const circumference = 2 * Math.PI * 48;
  let offset = 0;

  return (
    <article className="panel dashboard-chart-card">
      <ChartHeading title="Membership mix" description="Current member status" />
      <div className="membership-chart-content">
        <svg
          className="membership-donut"
          viewBox="0 0 128 128"
          role="img"
          aria-label={`${total} members on record`}
        >
          <circle cx="64" cy="64" r="48" fill="none" stroke="#edf0ed" strokeWidth="14" />
          <g transform="rotate(-90 64 64)">
            {entries.map((entry) => {
              const length = total ? (entry.value / total) * circumference : 0;
              const segment = (
                <circle
                  key={entry.label}
                  cx="64"
                  cy="64"
                  r="48"
                  fill="none"
                  stroke={entry.color}
                  strokeWidth="14"
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += length;
              return segment;
            })}
          </g>
          <text x="64" y="61" textAnchor="middle" className="donut-total">
            {total}
          </text>
          <text x="64" y="77" textAnchor="middle" className="donut-caption">
            members
          </text>
        </svg>
        <div className="chart-legend">
          {entries.map((entry) => (
            <div className="chart-legend-row" key={entry.label}>
              <span className="chart-legend-label">
                <i style={{ backgroundColor: entry.color }} />
                {entry.label}
              </span>
              <b>{entry.value}</b>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

function MonthlyActivityChart({
  points,
  financeAccess,
  personalAccess,
}: {
  points: MonthPoint[];
  financeAccess: boolean;
  personalAccess: boolean;
}) {
  const maximum = Math.max(1, ...points.flatMap((point) => [point.payments, point.obligations]));
  const chart = { left: 46, right: 520, top: 18, bottom: 175 };
  const x = (index: number) => chart.left + (index * (chart.right - chart.left)) / 5;
  const y = (value: number) => chart.bottom - (value / maximum) * (chart.bottom - chart.top);
  const linePath = (field: "payments" | "obligations") =>
    points.map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point[field])}`).join(" ");

  return (
    <article className="panel dashboard-chart-card dashboard-trend-card">
      <ChartHeading
        title={
          financeAccess
            ? "Monthly cash flow"
            : personalAccess
              ? "Your monthly activity"
              : "Monthly activity"
        }
        description="Payments compared with recorded obligations"
      />
      {points.some((point) => point.payments || point.obligations) ? (
        <>
          <div className="trend-legend">
            <span>
              <i className="trend-dot payments-dot" /> Payments
            </span>
            <span>
              <i className="trend-dot obligations-dot" /> Obligations
            </span>
          </div>
          <svg
            className="activity-chart"
            viewBox="0 0 560 218"
            role="img"
            aria-label="Payments and obligations over six months"
          >
            {[0, 0.5, 1].map((fraction) => {
              const value = maximum * fraction;
              const yPosition = y(value);
              return (
                <g key={fraction}>
                  <line
                    x1={chart.left}
                    x2={chart.right}
                    y1={yPosition}
                    y2={yPosition}
                    className="chart-grid-line"
                  />
                  <text x="4" y={yPosition + 4} className="chart-axis-label">
                    {shortMoney(value)}
                  </text>
                </g>
              );
            })}
            <path d={linePath("payments")} className="chart-line chart-line-payments" />
            <path d={linePath("obligations")} className="chart-line chart-line-obligations" />
            {points.map((point, index) => (
              <g key={point.key}>
                <circle
                  cx={x(index)}
                  cy={y(point.payments)}
                  r="4"
                  className="chart-point-payments"
                />
                <circle
                  cx={x(index)}
                  cy={y(point.obligations)}
                  r="4"
                  className="chart-point-obligations"
                />
                <text x={x(index)} y="202" textAnchor="middle" className="chart-axis-label">
                  {point.label}
                </text>
              </g>
            ))}
          </svg>
          <p className="chart-footnote">
            {financeAccess
              ? "Based on detailed transactions and obligations; imported opening balances are separate."
              : "Only your own financial activity is shown."}
          </p>
        </>
      ) : (
        <ChartEmptyState>
          {financeAccess
            ? "Monthly trends will build as detailed transactions and obligations are recorded. Imported totals are not treated as monthly activity."
            : personalAccess
              ? "Your financial activity will appear here as detailed transactions are recorded."
              : "Financial activity is limited to the treasurer and each member’s own records."}
        </ChartEmptyState>
      )}
    </article>
  );
}

function AmountChart({
  title,
  description,
  points,
  emptyMessage,
}: {
  title: string;
  description: string;
  points: AmountPoint[];
  emptyMessage: string;
}) {
  const maximum = Math.max(0, ...points.map((point) => point.value));

  return (
    <article className="panel dashboard-chart-card">
      <ChartHeading title={title} description={description} />
      {points.length ? (
        <div className="amount-chart-list">
          {points.map((point, index) => (
            <div className="amount-chart-row" key={point.label}>
              <div className="amount-chart-label">
                <span>{point.label}</span>
                <b>{formatKes(point.value)}</b>
              </div>
              <div className="amount-chart-track">
                <span
                  className="amount-chart-bar"
                  style={{
                    width: `${maximum ? Math.max(2, (point.value / maximum) * 100) : 0}%`,
                    backgroundColor: colors[index % colors.length],
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <ChartEmptyState>{emptyMessage}</ChartEmptyState>
      )}
    </article>
  );
}

function ChartHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="dashboard-chart-heading">
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      <span className="chart-heading-mark" aria-hidden="true">
        ↗
      </span>
    </div>
  );
}

function ChartEmptyState({ children }: { children: string }) {
  return <p className="chart-empty-state">{children}</p>;
}

function buildMonthlyActivity(ledger: LedgerEntry[]): MonthPoint[] {
  const currentMonth = new Date();
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 5 + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return {
      key,
      label: date.toLocaleString("en-KE", { month: "short" }),
      payments: 0,
      obligations: 0,
    };
  });
  const byMonth = new Map(months.map((month) => [month.key, month]));

  for (const entry of ledger) {
    const month = byMonth.get(entry.record_date.slice(0, 7));
    if (!month) continue;
    if (entry.kind === "payment") month.payments += entry.amount;
    else month.obligations += entry.amount;
  }

  return months;
}

function buildPaymentCategories(ledger: LedgerEntry[]): AmountPoint[] {
  const totals = new Map<string, number>();
  for (const entry of ledger) {
    if (entry.kind !== "payment") continue;
    totals.set(entry.category, (totals.get(entry.category) || 0) + entry.amount);
  }

  return [...totals]
    .map(([category, value]) => ({ label: getCategoryLabel(category), value }))
    .sort((left, right) => right.value - left.value)
    .slice(0, 5);
}

function buildMemberBalances(members: Member[]): AmountPoint[] {
  return members
    .map((member) => ({
      label: member.name,
      value: Object.values(member.categories).reduce(
        (total, category) => total + Math.max(0, category.current_due),
        0,
      ),
    }))
    .filter((member) => member.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, 5);
}

function shortMoney(amount: number): string {
  if (amount >= 1000) return `${(amount / 1000).toFixed(0)}k`;
  return amount.toFixed(0);
}
