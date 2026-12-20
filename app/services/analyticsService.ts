import { and, count, eq, isNull } from "drizzle-orm";
import { db } from "~/db";
import { coupons } from "~/db/schema";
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
