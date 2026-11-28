import type { DashboardSummary } from "../../types";
import { getCategoryLabel } from "../../utils/categories";
import { formatKes } from "../../utils/format";

interface DashboardChartsProps {
  summary: DashboardSummary | null;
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

export function DashboardCharts({ summary }: DashboardChartsProps) {
  const monthlyActivity = summary?.monthly_activity || [];
  const paymentCategories = (summary?.payment_categories || []).map((entry) => ({
    label: getCategoryLabel(entry.category),
    value: entry.amount,
  }));
  const memberBalances = (summary?.member_balances || [])
    .map((member) => ({ label: member.name, value: Math.max(0, member.current_due) }))
    .filter((member) => member.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, 5);

  return (
    <section className="dashboard-chart-layout" aria-label="Group charts and trends">
      <MembershipChart summary={summary} />
      <MonthlyActivityChart points={monthlyActivity} />
      <AmountChart
        title="Payment mix"
        description="Recorded ledger payments by category"
        points={paymentCategories}
        emptyMessage="Payment categories will appear as transactions are recorded."
      />
      <AmountChart
        title="Highest member balances"
        description="Estimated amount currently due"
        points={memberBalances}
        emptyMessage="No current balances to display."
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

function MonthlyActivityChart({ points }: { points: MonthPoint[] }) {
  const maximum = Math.max(1, ...points.flatMap((point) => [point.payments, point.obligations]));
  const chart = { left: 46, right: 520, top: 18, bottom: 175 };
  const x = (index: number) => chart.left + (index * (chart.right - chart.left)) / 5;
  const y = (value: number) => chart.bottom - (value / maximum) * (chart.bottom - chart.top);
  const linePath = (field: "payments" | "obligations") =>
    points.map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point[field])}`).join(" ");

  return (
    <article className="panel dashboard-chart-card dashboard-trend-card">
      <ChartHeading
        title="Monthly cash flow"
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
            Based on detailed transactions and obligations; imported opening balances are separate.
          </p>
        </>
      ) : (
        <ChartEmptyState>
          Monthly trends will build as detailed transactions and obligations are recorded. Imported
          totals are not treated as monthly activity.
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

function shortMoney(amount: number): string {
  if (amount >= 1000) return `${(amount / 1000).toFixed(0)}k`;
  return amount.toFixed(0);
}
