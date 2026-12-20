import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the modules pick up our test db
import {
  getCourseCompletion,
  getCourseEarnings,
  getCourseQuizStats,
  getCourseStudentStats,
  getInstructorSummary,
} from "./analyticsService";
import { enrollUser } from "./enrollmentService";
import { createPurchase, createTeamPurchase } from "./purchaseService";
import { redeemCoupon } from "./couponService";
import { createModule } from "./moduleService";
import { createLesson } from "./lessonService";
import { markLessonComplete } from "./progressService";
import { createQuiz, recordAttempt } from "./quizService";

let emailCounter = 0;
function createStudent(name = "Student") {
  emailCounter += 1;
  return testDb
    .insert(schema.users)
    .values({
      name,
      email: `student${emailCounter}@example.com`,
      role: schema.UserRole.Student,
    })
    .returning()
    .get();
}

function addLessons(courseId: number, lessonCount: number) {
  const mod = createModule(courseId, "Module", null);
  return Array.from({ length: lessonCount }, (_, i) =>
    createLesson(mod.id, `Lesson ${i + 1}`, null, null, null, null)
  );
}

function enrolledStudentWithProgress(
  courseId: number,
  completedLessons: { id: number }[]
) {
  const student = createStudent();
  buyAndEnroll(student.id, courseId);
  for (const lesson of completedLessons) {
    markLessonComplete(student.id, lesson.id);
  }
  return student;
}

// Each attempt is [score, passed], recorded in order.
function attemptQuiz(
  userId: number,
  quizId: number,
  attempts: [score: number, passed: boolean][]
) {
  for (const [score, passed] of attempts) {
    recordAttempt(userId, quizId, score, passed);
  }
}

let slugCounter = 0;
function addCourse(
  instructorId: number,
  title: string,
  status: schema.CourseStatus = schema.CourseStatus.Published
) {
  slugCounter += 1;
  return testDb
    .insert(schema.courses)
    .values({
      title,
      slug: `course-${slugCounter}`,
      description: "A course",
      salesCopy: "Sales copy",
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

function createInstructor() {
  emailCounter += 1;
  return testDb
    .insert(schema.users)
    .values({
      name: "Other Instructor",
      email: `instructor${emailCounter}@example.com`,
      role: schema.UserRole.Instructor,
    })
    .returning()
    .get();
}

function buyAndEnroll(userId: number, courseId: number) {
  createPurchase(userId, courseId, 4999, "US");
  enrollUser(userId, courseId, false, false);
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getCourseStudentStats", () => {
    it("counts students who bought the course individually", () => {
      buyAndEnroll(base.user.id, base.course.id);
      buyAndEnroll(createStudent().id, base.course.id);

      const stats = getCourseStudentStats(base.course.id);

      expect(stats.enrollmentCount).toBe(2);
    });

    it("counts redeemed team seats as students and unredeemed seats as unclaimed", () => {
      const buyer = createStudent("Team Buyer");
      const { coupons } = createTeamPurchase(buyer.id, base.course.id, 4999 * 3, "US", 3);
      redeemCoupon(coupons[0].code, createStudent().id, "US");

      buyAndEnroll(base.user.id, base.course.id);

      const stats = getCourseStudentStats(base.course.id);

      expect(stats.enrollmentCount).toBe(2);
      expect(stats.unclaimedSeats).toBe(2);
    });

    it("ignores enrollments and seats belonging to other courses", () => {
      const otherCourse = testDb
        .insert(schema.courses)
        .values({
          title: "Other Course",
          slug: "other-course",
          description: "Another course",
          salesCopy: "Sales copy",
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      buyAndEnroll(base.user.id, otherCourse.id);
      createTeamPurchase(createStudent().id, otherCourse.id, 4999 * 2, "US", 2);

      const stats = getCourseStudentStats(base.course.id);

      expect(stats).toEqual({ enrollmentCount: 0, unclaimedSeats: 0 });
    });
  });

  describe("getCourseEarnings", () => {
    it("sums amountPaid across every purchase of the course", () => {
      createPurchase(base.user.id, base.course.id, 4999, "US");
      createPurchase(createStudent().id, base.course.id, 2500, "IN");
      createTeamPurchase(createStudent().id, base.course.id, 4999 * 3, "US", 3);

      const earnings = getCourseEarnings(base.course.id);

      expect(earnings.grossTotal).toBe(22496);
    });

    it("splits earnings between individual and team purchases", () => {
      createPurchase(base.user.id, base.course.id, 4999, "US");
      createPurchase(createStudent().id, base.course.id, 2500, "IN");
      createTeamPurchase(createStudent().id, base.course.id, 4999 * 3, "US", 3);

      const earnings = getCourseEarnings(base.course.id);

      expect(earnings.individualTotal).toBe(7499);
      expect(earnings.teamTotal).toBe(14997);
    });

    it("groups revenue by country, sorted by revenue descending", () => {
      createPurchase(base.user.id, base.course.id, 2500, "IN");
      createPurchase(createStudent().id, base.course.id, 2500, "IN");
      createPurchase(createStudent().id, base.course.id, 4999, "US");
      createPurchase(createStudent().id, base.course.id, 3000, "BR");
      createTeamPurchase(createStudent().id, base.course.id, 3000 * 2, "BR", 2);

      const earnings = getCourseEarnings(base.course.id);

      expect(earnings.byCountry).toEqual([
        { country: "BR", purchaseCount: 2, revenue: 9000 },
        { country: "IN", purchaseCount: 2, revenue: 5000 },
        { country: "US", purchaseCount: 1, revenue: 4999 },
      ]);
    });

    it("groups purchases with no country as Unknown", () => {
      createPurchase(base.user.id, base.course.id, 4999, null);
      createTeamPurchase(createStudent().id, base.course.id, 4999 * 2, null, 2);
      createPurchase(createStudent().id, base.course.id, 2500, "IN");

      const earnings = getCourseEarnings(base.course.id);

      expect(earnings.byCountry).toEqual([
        { country: "Unknown", purchaseCount: 2, revenue: 14997 },
        { country: "IN", purchaseCount: 1, revenue: 2500 },
      ]);
    });

    it("returns zero earnings when the course has no purchases of its own", () => {
      const otherCourse = testDb
        .insert(schema.courses)
        .values({
          title: "Other Course",
          slug: "other-course",
          description: "Another course",
          salesCopy: "Sales copy",
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      createPurchase(base.user.id, otherCourse.id, 4999, "US");
      createTeamPurchase(createStudent().id, otherCourse.id, 4999 * 2, "US", 2);

      const earnings = getCourseEarnings(base.course.id);

      expect(earnings).toEqual({
        grossTotal: 0,
        individualTotal: 0,
        teamTotal: 0,
        byCountry: [],
      });
    });
  });

  describe("getCourseCompletion", () => {
    it("counts a student as complete only when every lesson is completed", () => {
      const lessons = addLessons(base.course.id, 4);
      enrolledStudentWithProgress(base.course.id, lessons);
      enrolledStudentWithProgress(base.course.id, lessons.slice(0, 3));

      const completion = getCourseCompletion(base.course.id);

      expect(completion.completedCount).toBe(1);
      expect(completion.enrolledCount).toBe(2);
      expect(completion.completionRate).toBe(0.5);
    });

    it("buckets students by progress, with each boundary opening the next bucket", () => {
      const lessons = addLessons(base.course.id, 4);
      for (const done of [0, 1, 2, 3, 4, 4]) {
        enrolledStudentWithProgress(base.course.id, lessons.slice(0, done));
      }

      const completion = getCourseCompletion(base.course.id);

      expect(completion.buckets).toEqual([
        { label: "0–25%", count: 1 },
        { label: "25–50%", count: 1 },
        { label: "50–75%", count: 1 },
        { label: "75–99%", count: 1 },
        { label: "100%", count: 2 },
      ]);
    });

    it("puts a student one lesson short of the end in 75–99%, not 100%", () => {
      const lessons = addLessons(base.course.id, 200);
      enrolledStudentWithProgress(base.course.id, lessons.slice(0, 199));

      const completion = getCourseCompletion(base.course.id);

      expect(completion.buckets.map((b) => b.count)).toEqual([0, 0, 0, 1, 0]);
    });

    it("ignores progress from users who are not enrolled, such as staff previews", () => {
      const lessons = addLessons(base.course.id, 2);
      for (const lesson of lessons) {
        markLessonComplete(base.instructor.id, lesson.id);
      }
      enrolledStudentWithProgress(base.course.id, lessons.slice(0, 1));

      const completion = getCourseCompletion(base.course.id);

      expect(completion.enrolledCount).toBe(1);
      expect(completion.completedCount).toBe(0);
      expect(completion.completionRate).toBe(0);
      expect(completion.buckets.map((b) => b.count)).toEqual([0, 0, 1, 0, 0]);
    });

    it("has no completion rate or distribution when the course has no lessons", () => {
      enrolledStudentWithProgress(base.course.id, []);

      const completion = getCourseCompletion(base.course.id);

      expect(completion.enrolledCount).toBe(1);
      expect(completion.completionRate).toBeNull();
      expect(completion.buckets.map((b) => b.count)).toEqual([0, 0, 0, 0, 0]);
    });

    it("has no completion rate when nobody is enrolled", () => {
      const lessons = addLessons(base.course.id, 2);
      markLessonComplete(base.user.id, lessons[0].id);

      const completion = getCourseCompletion(base.course.id);

      expect(completion.enrolledCount).toBe(0);
      expect(completion.completionRate).toBeNull();
      expect(completion.buckets.map((b) => b.count)).toEqual([0, 0, 0, 0, 0]);
    });
  });

  describe("getCourseQuizStats", () => {
    it("lists one row per quiz, labelled with its lesson, even with no attempts", () => {
      const [intro, wrapUp] = addLessons(base.course.id, 2);
      createQuiz(wrapUp.id, "Final quiz", 0.7);
      createQuiz(intro.id, "Warm-up quiz", 0.7);
      enrolledStudentWithProgress(base.course.id, []);

      const stats = getCourseQuizStats(base.course.id);

      expect(stats.map((q) => [q.lessonTitle, q.quizTitle])).toEqual([
        ["Lesson 1", "Warm-up quiz"],
        ["Lesson 2", "Final quiz"],
      ]);
      expect(stats[0]).toMatchObject({
        studentsAttempted: 0,
        firstAttemptAverageScore: null,
        firstAttemptPassRate: null,
        averageAttemptsPerStudent: null,
        enrolledPassRate: 0,
      });
    });

    it("scores first attempts separately from retakes", () => {
      const [lesson] = addLessons(base.course.id, 1);
      const quiz = createQuiz(lesson.id, "Quiz", 0.7);
      const retaker = enrolledStudentWithProgress(base.course.id, []);
      const aceStudent = enrolledStudentWithProgress(base.course.id, []);
      const struggler = enrolledStudentWithProgress(base.course.id, []);
      attemptQuiz(retaker.id, quiz.id, [[0.4, false], [0.8, true]]);
      attemptQuiz(aceStudent.id, quiz.id, [[0.9, true]]);
      attemptQuiz(struggler.id, quiz.id, [[0.5, false], [0.6, false], [0.65, false]]);

      const [stats] = getCourseQuizStats(base.course.id);

      expect(stats.studentsAttempted).toBe(3);
      expect(stats.firstAttemptAverageScore).toBeCloseTo(0.6);
      expect(stats.firstAttemptPassRate).toBeCloseTo(1 / 3);
      expect(stats.averageAttemptsPerStudent).toBe(2);
    });

    it("counts an eventual pass on a retake towards enrolled students who passed", () => {
      const [lesson] = addLessons(base.course.id, 1);
      const quiz = createQuiz(lesson.id, "Quiz", 0.7);
      const retaker = enrolledStudentWithProgress(base.course.id, []);
      const failer = enrolledStudentWithProgress(base.course.id, []);
      enrolledStudentWithProgress(base.course.id, []); // never attempts
      enrolledStudentWithProgress(base.course.id, []); // never attempts
      attemptQuiz(retaker.id, quiz.id, [[0.4, false], [0.8, true], [0.6, false]]);
      attemptQuiz(failer.id, quiz.id, [[0.3, false], [0.5, false]]);

      const [stats] = getCourseQuizStats(base.course.id);

      expect(stats.firstAttemptPassRate).toBe(0);
      expect(stats.enrolledPassRate).toBe(0.25);
    });

    it("ignores attempts by users not enrolled in the course", () => {
      const [lesson] = addLessons(base.course.id, 1);
      const quiz = createQuiz(lesson.id, "Quiz", 0.7);
      const student = enrolledStudentWithProgress(base.course.id, []);
      attemptQuiz(student.id, quiz.id, [[0.5, false]]);
      attemptQuiz(base.instructor.id, quiz.id, [[1, true], [1, true], [1, true]]);

      const [stats] = getCourseQuizStats(base.course.id);

      expect(stats).toMatchObject({
        studentsAttempted: 1,
        firstAttemptAverageScore: 0.5,
        firstAttemptPassRate: 0,
        averageAttemptsPerStudent: 1,
        enrolledPassRate: 0,
      });
    });

    it("returns no rows when the course has no quizzes", () => {
      addLessons(base.course.id, 2);
      enrolledStudentWithProgress(base.course.id, []);

      expect(getCourseQuizStats(base.course.id)).toEqual([]);
    });
  });

  describe("getInstructorSummary", () => {
    it("lists each owned course with its status, enrollments, earnings, and completion rate", () => {
      const [lesson] = addLessons(base.course.id, 1);
      enrolledStudentWithProgress(base.course.id, [lesson]);
      enrolledStudentWithProgress(base.course.id, []);
      const draft = addCourse(base.instructor.id, "Draft Course", schema.CourseStatus.Draft);

      const summary = getInstructorSummary(base.instructor.id);

      expect(summary.courses).toEqual([
        {
          id: base.course.id,
          title: "Test Course",
          status: schema.CourseStatus.Published,
          enrollmentCount: 2,
          grossEarnings: 9998,
          completionRate: 0.5,
        },
        {
          id: draft.id,
          title: "Draft Course",
          status: schema.CourseStatus.Draft,
          enrollmentCount: 0,
          grossEarnings: 0,
          completionRate: null,
        },
      ]);
    });

    it("never includes another instructor's courses or their students and earnings", () => {
      const other = createInstructor();
      const othersCourse = addCourse(other.id, "Someone Else's Course");
      buyAndEnroll(base.user.id, othersCourse.id);

      const summary = getInstructorSummary(base.instructor.id);

      expect(summary.courses.map((c) => c.title)).toEqual(["Test Course"]);
      expect(summary).toMatchObject({
        totalEnrollments: 0,
        uniqueStudents: 0,
        totalGrossEarnings: 0,
      });
    });

    it("counts a student enrolled in several of the instructor's courses once", () => {
      const second = addCourse(base.instructor.id, "Second Course");
      buyAndEnroll(base.user.id, base.course.id);
      buyAndEnroll(base.user.id, second.id);
      buyAndEnroll(createStudent().id, second.id);

      const summary = getInstructorSummary(base.instructor.id);

      expect(summary.totalEnrollments).toBe(3);
      expect(summary.uniqueStudents).toBe(2);
      expect(summary.totalGrossEarnings).toBe(4999 * 3);
    });

    it("leaves draft courses out of the totals but keeps them in the course list", () => {
      const draft = addCourse(base.instructor.id, "Draft Course", schema.CourseStatus.Draft);
      const archived = addCourse(base.instructor.id, "Archived Course", schema.CourseStatus.Archived);
      buyAndEnroll(base.user.id, base.course.id);
      buyAndEnroll(base.user.id, archived.id);
      const draftOnlyStudent = createStudent();
      buyAndEnroll(draftOnlyStudent.id, draft.id);

      const summary = getInstructorSummary(base.instructor.id);

      expect(summary).toMatchObject({
        totalEnrollments: 2,
        uniqueStudents: 1,
        totalGrossEarnings: 4999 * 2,
      });
      expect(summary.courses.find((c) => c.id === draft.id)).toMatchObject({
        enrollmentCount: 1,
        grossEarnings: 4999,
      });
    });
  });
});
