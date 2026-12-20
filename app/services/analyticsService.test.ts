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
import { getCourseStudentStats } from "./analyticsService";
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
});
