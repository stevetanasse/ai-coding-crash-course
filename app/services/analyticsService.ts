import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  sum,
} from "drizzle-orm";
import { db } from "~/db";
import {
  coupons,
  enrollments,
  lessonProgress,
  lessons,
  LessonProgressStatus,
  modules,
  purchases,
} from "~/db/schema";
import { getEnrollmentCountForCourse } from "~/services/enrollmentService";
import { getTotalLessonCount } from "~/services/progressService";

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
  const revenue = sum(purchases.amountPaid).mapWith(Number);
  const ofCourse = eq(purchases.courseId, courseId);

  const totals = db
    .select({ isTeam: isTeamPurchase.mapWith(Boolean), total: revenue })
    .from(purchases)
    .where(ofCourse)
    .groupBy(isTeamPurchase)
    .all();

  const individualTotal = totals.find((t) => !t.isTeam)?.total ?? 0;
  const teamTotal = totals.find((t) => t.isTeam)?.total ?? 0;

  const country = sql<string>`coalesce(${purchases.country}, 'Unknown')`;
  const byCountry = db
    .select({
      country,
      purchaseCount: count(),
      revenue,
    })
    .from(purchases)
    .where(ofCourse)
    .groupBy(country)
    .orderBy(desc(revenue), asc(country))
    .all();

  return {
    grossTotal: individualTotal + teamTotal,
    individualTotal,
    teamTotal,
    byCountry,
  };
}

// Ordered by progress; the case expression in getCourseCompletion yields
// indexes into this list, ending with the complete bucket.
const PROGRESS_BUCKETS = ["0–25%", "25–50%", "50–75%", "75–99%", "100%"];
const COMPLETE_BUCKET = PROGRESS_BUCKETS.length - 1;

/**
 * Whether enrolled students finish a course. A student is complete when they
 * have completed every lesson currently in the course; quizzes and
 * `enrollments.completedAt` play no part. Progress from users who are not
 * enrolled (staff previews) is ignored.
 */
export function getCourseCompletion(courseId: number) {
  const courseLessonIds = db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId));

  const lessonCount = getTotalLessonCount(courseId);

  const perStudent = db
    .select({
      userId: enrollments.userId,
      completedLessons: sql<number>`count(distinct ${lessonProgress.lessonId})`.as(
        "completed_lessons"
      ),
    })
    .from(enrollments)
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.userId, enrollments.userId),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        inArray(lessonProgress.lessonId, courseLessonIds)
      )
    )
    .where(eq(enrollments.courseId, courseId))
    .groupBy(enrollments.userId)
    .as("per_student");

  // Integer comparisons rather than percentages, so nobody rounds up into
  // 100% and each boundary (25%, 50%, 75%) opens the next bucket.
  const { completedLessons } = perStudent;
  const bucketIndex = sql<number>`case
    when ${completedLessons} >= ${lessonCount} then ${COMPLETE_BUCKET}
    when ${completedLessons} * 4 >= ${lessonCount} * 3 then 3
    when ${completedLessons} * 2 >= ${lessonCount} then 2
    when ${completedLessons} * 4 >= ${lessonCount} then 1
    else 0 end`.mapWith(Number);

  const countsByBucket = db
    .select({ bucket: bucketIndex, count: count() })
    .from(perStudent)
    .groupBy(bucketIndex)
    .all();

  const buckets = PROGRESS_BUCKETS.map((label, i) => ({
    label,
    count:
      lessonCount > 0
        ? (countsByBucket.find((b) => b.bucket === i)?.count ?? 0)
        : 0,
  }));

  const enrolledCount = countsByBucket.reduce(
    (total, bucket) => total + bucket.count,
    0
  );
  const completedCount = buckets[COMPLETE_BUCKET].count;

  return {
    lessonCount,
    enrolledCount,
    completedCount,
    buckets,
    completionRate:
      lessonCount > 0 && enrolledCount > 0
        ? completedCount / enrolledCount
        : null,
  };
}
