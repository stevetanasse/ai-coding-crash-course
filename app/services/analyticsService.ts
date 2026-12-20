import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  exists,
  isNull,
  ne,
  sql,
  sum,
} from "drizzle-orm";
import { db } from "~/db";
import {
  coupons,
  courses,
  CourseStatus,
  enrollments,
  lessonProgress,
  lessons,
  LessonProgressStatus,
  modules,
  purchases,
  quizAttempts,
  quizzes,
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
// Gross earnings: the sum of `amountPaid`, already PPP-adjusted.
const grossRevenue = () => sum(purchases.amountPaid);

const isTeamPurchase = sql<number>`exists (select 1 from "coupons" where "coupons"."purchase_id" = "purchases"."id")`;

/**
 * Gross earnings for a course, in cents: the sum of `amountPaid` (already
 * PPP-adjusted), split into individual and team purchases. No platform cut,
 * refunds, or currency conversion.
 */
export function getCourseEarnings(courseId: number) {
  const revenue = grossRevenue().mapWith(Number);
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

/**
 * Per-quiz figures for a course, in lesson order, revealing which quizzes
 * trip students up.
 */
export function getCourseQuizStats(courseId: number) {
  const courseQuizzes = db
    .select({
      quizId: quizzes.id,
      quizTitle: quizzes.title,
      lessonTitle: lessons.title,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(lessons.position), asc(quizzes.id))
    .all();
  if (courseQuizzes.length === 0) return [];

  // Only attempts by enrolled students count; staff previews are ignored.
  // A semi-join, so a duplicated enrollment row cannot double attempts.
  const isEnrolled = exists(
    db
      .select({ one: sql`1` })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.userId, quizAttempts.userId),
          eq(enrollments.courseId, courseId)
        )
      )
  );

  const numberedAttempts = db
    .select({
      quizId: quizAttempts.quizId,
      userId: quizAttempts.userId,
      score: quizAttempts.score,
      passed: quizAttempts.passed,
      attemptNumber: sql<number>`row_number() over (
        partition by ${quizAttempts.quizId}, ${quizAttempts.userId}
        order by ${quizAttempts.attemptedAt}, ${quizAttempts.id})`.as(
        "attempt_number"
      ),
    })
    .from(quizAttempts)
    .where(
      and(
        inArray(
          quizAttempts.quizId,
          courseQuizzes.map((q) => q.quizId)
        ),
        isEnrolled
      )
    )
    .as("numbered_attempts");

  const { attemptNumber } = numberedAttempts;
  const isFirstAttempt = sql`${attemptNumber} = 1`;
  const statsByQuiz = db
    .select({
      quizId: numberedAttempts.quizId,
      studentsAttempted: sql<number>`count(distinct ${numberedAttempts.userId})`.mapWith(Number),
      attemptCount: count(),
      firstAttemptAverageScore: sql<number>`avg(case when ${isFirstAttempt} then ${numberedAttempts.score} end)`.mapWith(Number),
      firstAttemptPassRate: sql<number>`avg(case when ${isFirstAttempt} then ${numberedAttempts.passed} end)`.mapWith(Number),
      studentsPassed: sql<number>`count(distinct case when ${numberedAttempts.passed} then ${numberedAttempts.userId} end)`.mapWith(Number),
    })
    .from(numberedAttempts)
    .groupBy(numberedAttempts.quizId)
    .all();

  const enrolledCount = getEnrollmentCountForCourse(courseId);

  return courseQuizzes.map((quiz) => {
    const stats = statsByQuiz.find((s) => s.quizId === quiz.quizId);
    return {
      ...quiz,
      studentsAttempted: stats?.studentsAttempted ?? 0,
      firstAttemptAverageScore: stats?.firstAttemptAverageScore ?? null,
      firstAttemptPassRate: stats?.firstAttemptPassRate ?? null,
      averageAttemptsPerStudent: stats
        ? stats.attemptCount / stats.studentsAttempted
        : null,
      // Out of every enrolled student, not just those who attempted.
      enrolledPassRate:
        enrolledCount > 0 ? (stats?.studentsPassed ?? 0) / enrolledCount : null,
    };
  });
}

/**
 * Every course the instructor owns, drafts included, with its headline
 * figures, for the analytics summary page.
 */
export function getInstructorSummary(instructorId: number) {
  const enrollmentCounts = db
    .select({ courseId: enrollments.courseId, count: count().as("count") })
    .from(enrollments)
    .groupBy(enrollments.courseId)
    .as("enrollment_counts");

  const earnings = db
    .select({
      courseId: purchases.courseId,
      total: grossRevenue().as("total"),
    })
    .from(purchases)
    .groupBy(purchases.courseId)
    .as("earnings");

  const rows = db
    .select({
      id: courses.id,
      title: courses.title,
      status: courses.status,
      enrollmentCount: sql<number>`coalesce(${enrollmentCounts.count}, 0)`.mapWith(Number),
      grossEarnings: sql<number>`coalesce(${earnings.total}, 0)`.mapWith(Number),
    })
    .from(courses)
    .leftJoin(enrollmentCounts, eq(enrollmentCounts.courseId, courses.id))
    .leftJoin(earnings, eq(earnings.courseId, courses.id))
    .where(eq(courses.instructorId, instructorId))
    .orderBy(asc(courses.id))
    .all();

  // Drafts are listed but kept out of the totals so unpublished work doesn't
  // distort them.
  const nonDraftRows = rows.filter((row) => row.status !== CourseStatus.Draft);
  const totalEnrollments = nonDraftRows.reduce(
    (total, row) => total + row.enrollmentCount,
    0
  );
  const totalGrossEarnings = nonDraftRows.reduce(
    (total, row) => total + row.grossEarnings,
    0
  );

  // A student in several of the instructor's courses counts once.
  const uniqueStudents =
    db
      .select({ count: countDistinct(enrollments.userId) })
      .from(enrollments)
      .innerJoin(courses, eq(enrollments.courseId, courses.id))
      .where(
        and(
          eq(courses.instructorId, instructorId),
          ne(courses.status, CourseStatus.Draft)
        )
      )
      .get()?.count ?? 0;

  return {
    totalEnrollments,
    uniqueStudents,
    totalGrossEarnings,
    courses: rows.map((row) => ({
      ...row,
      completionRate: getCourseCompletion(row.id).completionRate,
    })),
  };
}
