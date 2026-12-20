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
import { getCourseEarnings, getCourseStudentStats } from "./analyticsService";
import { enrollUser } from "./enrollmentService";
import { createPurchase, createTeamPurchase } from "./purchaseService";
import { redeemCoupon } from "./couponService";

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
});
