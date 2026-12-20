import { and, count, desc, eq, isNull, sql, sum } from "drizzle-orm";
import { db } from "~/db";
import { coupons, purchases } from "~/db/schema";
import { getEnrollmentCountForCourse } from "~/services/enrollmentService";

// ─── Instructor Analytics ───
// Read-only aggregates for the instructor analytics pages. Every figure is
// computed in SQL rather than by looping over per-student helpers.

/**
 * Students in a course: every enrollment (individual purchase or redeemed
 * team seat), plus team seats bought for the course but not yet redeemed.
 */
export function getCourseStudentStats(courseId: number) {
  const unclaimed = db
    .select({ count: count() })
    .from(coupons)
    .where(
      and(eq(coupons.courseId, courseId), isNull(coupons.redeemedByUserId))
    )
    .get();

  return {
    enrollmentCount: getEnrollmentCountForCourse(courseId),
    unclaimedSeats: unclaimed?.count ?? 0,
  };
}

// A team purchase is a single row worth price × seats; its seats are the
// coupons generated from it. Individual purchases have no coupons.
// Columns are written out qualified because Drizzle drops table prefixes for
// embedded columns inside a select list, making a bare "id" ambiguous.
const isTeamPurchase = sql<number>`exists (select 1 from "coupons" where "coupons"."purchase_id" = "purchases"."id")`;

/**
 * Gross earnings for a course, in cents: the sum of `amountPaid` (already
 * PPP-adjusted), split into individual and team purchases. No platform cut,
 * refunds, or currency conversion.
 */
export function getCourseEarnings(courseId: number) {
  const totals = db
    .select({
      isTeam: isTeamPurchase.mapWith(Boolean),
      total: sum(purchases.amountPaid).mapWith(Number),
    })
    .from(purchases)
    .where(eq(purchases.courseId, courseId))
    .groupBy(isTeamPurchase)
    .all();

  const individualTotal = totals.find((t) => !t.isTeam)?.total ?? 0;
  const teamTotal = totals.find((t) => t.isTeam)?.total ?? 0;

  const country = sql<string>`coalesce(${purchases.country}, 'Unknown')`;
  const revenue = sum(purchases.amountPaid).mapWith(Number);
  const byCountry = db
    .select({
      country,
      purchaseCount: count(),
      revenue,
    })
    .from(purchases)
    .where(eq(purchases.courseId, courseId))
    .groupBy(country)
    .orderBy(desc(revenue))
    .all();

  return {
    grossTotal: individualTotal + teamTotal,
    individualTotal,
    teamTotal,
    byCountry,
  };
}
