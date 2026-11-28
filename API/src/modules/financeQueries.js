const roundMoney = (amount) => Math.round((Number(amount) || 0) * 100) / 100;

export function createFinanceQueries(database, { statuses, reference, statusOn }) {
  function memberSummary(member) {
    const rows = database
      .prepare(
        `SELECT category,'paid_new' kind,SUM(amount) amount
         FROM transactions WHERE member_id=? GROUP BY category
         UNION ALL
         SELECT category,'obligations_new',SUM(amount)
         FROM obligations WHERE member_id=? GROUP BY category
         UNION ALL
         SELECT category,balance_type,SUM(amount)
         FROM opening_balances WHERE member_id=? GROUP BY category,balance_type`,
      )
      .all(member.id, member.id, member.id);
    const categories = {};

    for (const row of rows) {
      const category = (categories[row.category] ||= {
        paid_new: 0,
        obligations_new: 0,
        historical_paid: 0,
        opening_arrears: 0,
        current_due: 0,
      });

      if (row.kind === "paid_new") category.paid_new = roundMoney(row.amount);
      else if (row.kind === "obligations_new") {
        category.obligations_new = roundMoney(row.amount);
      } else if (row.kind === "paid_historical") {
        category.historical_paid = roundMoney(row.amount);
      } else {
        category.opening_arrears = roundMoney(row.amount);
      }
    }

    for (const category of Object.values(categories)) {
      category.current_due = roundMoney(
        category.opening_arrears + category.obligations_new - category.paid_new,
      );
    }

    const statusHistory = database
      .prepare(
        `SELECT previous_status,new_status,effective_date,reason,official,created_at
         FROM status_history WHERE member_id=? ORDER BY effective_date,id`,
      )
      .all(member.id);

    return { ...member, categories, status_history: statusHistory };
  }

  function dashboard() {
    const memberCounts = Object.fromEntries(
      statuses.map((status) => [
        status,
        database.prepare("SELECT COUNT(*) n FROM members WHERE status=?").get(status).n,
      ]),
    );
    const sum = (query) => database.prepare(query).get().n;
    const monthlyActivity = dashboardMonthlyActivity();
    const paymentCategories = database
      .prepare(
        "SELECT category,SUM(amount) amount FROM transactions GROUP BY category ORDER BY amount DESC",
      )
      .all();
    const memberBalances = database
      .prepare(
        `SELECT m.id member_id,m.name,m.status,
           COALESCE((SELECT SUM(amount) FROM opening_balances ob WHERE ob.member_id=m.id AND ob.balance_type='opening_arrears'),0) opening_arrears,
           COALESCE((SELECT SUM(amount) FROM opening_balances ob WHERE ob.member_id=m.id AND ob.balance_type='opening_arrears'),0)
             + COALESCE((SELECT SUM(amount) FROM obligations o WHERE o.member_id=m.id),0)
             - COALESCE((SELECT SUM(amount) FROM transactions t WHERE t.member_id=m.id),0) current_due
         FROM members m ORDER BY LOWER(m.name)`,
      )
      .all();

    return {
      members: {
        active: memberCounts.ACTIVE,
        dormant: memberCounts.DORMANT,
        confirm: memberCounts["STATUS TO CONFIRM"],
        total: Object.values(memberCounts).reduce((total, count) => total + count, 0),
      },
      new_paid: roundMoney(sum("SELECT COALESCE(SUM(amount),0) n FROM transactions")),
      new_obligations: roundMoney(sum("SELECT COALESCE(SUM(amount),0) n FROM obligations")),
      opening_arrears: roundMoney(
        sum(
          "SELECT COALESCE(SUM(amount),0) n FROM opening_balances WHERE balance_type='opening_arrears'",
        ),
      ),
      monthly_activity: monthlyActivity,
      payment_categories: paymentCategories.map((row) => ({
        category: row.category,
        amount: roundMoney(row.amount),
      })),
      member_balances: memberBalances.map((row) => ({
        ...row,
        opening_arrears: roundMoney(row.opening_arrears),
        current_due: roundMoney(row.current_due),
      })),
      reference,
    };
  }

  function dashboardMonthlyActivity() {
    const current = new Date();
    const calendarParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
    }).formatToParts(current);
    const year = Number(calendarParts.find((part) => part.type === "year")?.value);
    const month = Number(calendarParts.find((part) => part.type === "month")?.value);
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(Date.UTC(year, month - 1 - 5 + index, 1, 12));
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
      return {
        key,
        label: date.toLocaleString("en-KE", {
          timeZone: "Africa/Nairobi",
          month: "short",
        }),
        payments: 0,
        obligations: 0,
      };
    });
    const start = `${months[0].key}-01`;
    const nextMonth = new Date(Date.UTC(year, month, 1, 12));
    const end = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const monthLookup = new Map(months.map((month) => [month.key, month]));
    const rows = database
      .prepare(
        `SELECT transaction_date record_date,amount,'payment' kind
         FROM transactions WHERE transaction_date>=? AND transaction_date<?
         UNION ALL
         SELECT obligation_date record_date,amount,'obligation' kind
         FROM obligations WHERE obligation_date>=? AND obligation_date<?`,
      )
      .all(start, end, start, end);

    for (const row of rows) {
      const month = monthLookup.get(row.record_date.slice(0, 7));
      if (!month) continue;
      if (row.kind === "payment") month.payments += Number(row.amount);
      else month.obligations += Number(row.amount);
    }

    return months.map((month) => ({
      ...month,
      payments: roundMoney(month.payments),
      obligations: roundMoney(month.obligations),
    }));
  }

  function report(asOf, memberId = null, memberOnly = false) {
    const allMembers = database.prepare("SELECT * FROM members ORDER BY name COLLATE NOCASE").all();
    const reportMembers = memberOnly
      ? allMembers.filter((member) => member.id === memberId)
      : allMembers;
    const members = reportMembers.map((member) => reportMember(member, asOf));

    return {
      as_of: asOf,
      members,
      opening_balances_are_separate: true,
      transaction_level_history_complete: false,
    };
  }

  function reportMember(member, asOf) {
    const categories = database
      .prepare(
        `SELECT category FROM opening_balances WHERE member_id=? AND statement_date<=?
         UNION
         SELECT category FROM obligations WHERE member_id=? AND obligation_date<=?
         UNION
         SELECT category FROM transactions WHERE member_id=? AND transaction_date<=?`,
      )
      .all(member.id, asOf, member.id, asOf, member.id, asOf)
      .map((row) => row.category);
    const balances = {};

    for (const category of categories) {
      balances[category] = reportCategory(member.id, category, asOf);
    }

    return {
      member_id: member.id,
      member_name: member.name,
      status_as_of: statusOn(member.id, asOf),
      categories: balances,
    };
  }

  function reportCategory(memberId, category, asOf) {
    const opening = database
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN balance_type='paid_historical' THEN amount ELSE 0 END),0)
             historical_paid,
           COALESCE(SUM(CASE WHEN balance_type='opening_arrears' THEN amount ELSE 0 END),0)
             opening_arrears
         FROM opening_balances
         WHERE member_id=? AND category=? AND statement_date<=?`,
      )
      .get(memberId, category, asOf);
    const obligations = database
      .prepare(
        "SELECT COALESCE(SUM(amount),0) n FROM obligations WHERE member_id=? AND category=? AND obligation_date<=?",
      )
      .get(memberId, category, asOf).n;
    const payments = database
      .prepare(
        "SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE member_id=? AND category=? AND transaction_date<=?",
      )
      .get(memberId, category, asOf).n;

    return {
      ...opening,
      obligations,
      payments,
      due: roundMoney(opening.opening_arrears + obligations - payments),
    };
  }

  return { memberSummary, dashboard, report };
}
