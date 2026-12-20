import { Link, data, isRouteErrorResponse } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { requireStaff } from "~/lib/access.server";
import { parseParams } from "~/lib/validation";
import { getCourseById } from "~/services/courseService";
import {
  getCourseCompletion,
  getCourseEarnings,
  getCourseQuizStats,
  getCourseStudentStats,
} from "~/services/analyticsService";
import { formatCents } from "~/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle,
  DollarSign,
  Ticket,
  User,
  Users,
} from "lucide-react";

const analyticsParamsSchema = z.object({
  courseId: z.coerce.number().int(),
});

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course?.title ?? "Course Analytics";
  return [
    { title: `Analytics: ${title} — Cadence` },
    { name: "description", content: `Analytics for ${title}` },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const { courseId } = parseParams(params, analyticsParamsSchema);

  await requireStaff(request, courseId);

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  return {
    course: { id: course.id, title: course.title },
    students: getCourseStudentStats(courseId),
    earnings: getCourseEarnings(courseId),
    completion: getCourseCompletion(courseId),
    quizzes: getCourseQuizStats(courseId),
  };
}

function formatPercent(rate: number | null) {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function StatCard({
  label,
  value,
  icon,
  hint,
}: {
  label: string;
  value: string | number;
  icon: React.ReactNode;
  hint?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {label}
        </CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        <div className="text-3xl font-bold">{value}</div>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default function CourseAnalytics({ loaderData }: Route.ComponentProps) {
  const { course, students, earnings, completion, quizzes } = loaderData;
  // The service leaves the rate null exactly when there is nothing to chart.
  const hasDistribution = completion.completionRate !== null;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/instructor" className="hover:text-foreground">
          My Courses
        </Link>
        <span className="mx-2">/</span>
        <Link to={`/instructor/${course.id}`} className="hover:text-foreground">
          {course.title}
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <Link
        to={`/instructor/${course.id}`}
        className="mb-4 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 size-4" />
        Back to course
      </Link>

      <h1 className="mb-8 text-3xl font-bold">Analytics: {course.title}</h1>

      <section aria-labelledby="students-heading">
        <h2 id="students-heading" className="mb-4 text-lg font-semibold">
          Students
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Enrolled students"
            value={students.enrollmentCount}
            icon={<Users className="size-4 text-muted-foreground" />}
            hint="Individual purchases and redeemed team seats"
          />
          <StatCard
            label="Unclaimed team seats"
            value={students.unclaimedSeats}
            icon={<Ticket className="size-4 text-muted-foreground" />}
            hint="Bought by teams but not yet redeemed"
          />
        </div>
      </section>

      <section aria-labelledby="earnings-heading" className="mt-10">
        <h2 id="earnings-heading" className="mb-4 text-lg font-semibold">
          Earnings
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label="Gross earnings"
            value={formatCents(earnings.grossTotal)}
            icon={<DollarSign className="size-4 text-muted-foreground" />}
            hint="All purchases, after regional pricing"
          />
          <StatCard
            label="Individual purchases"
            value={formatCents(earnings.individualTotal)}
            icon={<User className="size-4 text-muted-foreground" />}
          />
          <StatCard
            label="Team purchases"
            value={formatCents(earnings.teamTotal)}
            icon={<Users className="size-4 text-muted-foreground" />}
            hint="Each team purchase covers all of its seats"
          />
        </div>

        <h3 className="mb-3 mt-6 text-base font-semibold">Revenue by country</h3>
        {earnings.byCountry.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center">
              <p className="text-muted-foreground">No purchases yet.</p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-left">Country</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">Purchases</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {earnings.byCountry.map((row) => (
                      <tr
                        key={row.country}
                        className="border-b border-border last:border-0"
                      >
                        <td className="px-4 py-3 text-sm">{row.country}</td>
                        <td className="px-4 py-3 text-right text-sm">
                          {row.purchaseCount}
                        </td>
                        <td className="px-4 py-3 text-right text-sm font-medium">
                          {formatCents(row.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}
      </section>

      <section aria-labelledby="completion-heading" className="mt-10">
        <h2 id="completion-heading" className="mb-4 text-lg font-semibold">
          Completion
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Completion rate"
            value={
              completion.completionRate === null
                ? "—"
                : // Floor so 199 of 200 shows 99%, not 100%.
                  `${Math.floor(completion.completionRate * 100)}%`
            }
            icon={<CheckCircle className="size-4 text-muted-foreground" />}
            hint={`${completion.completedCount} of ${completion.enrolledCount} enrolled students finished every lesson`}
          />
        </div>

        <h3 className="mb-3 mt-6 text-base font-semibold">
          Progress distribution
        </h3>
        <Card>
          <CardContent className="py-6">
            {hasDistribution ? (
              <ul className="space-y-3">
                {completion.buckets.map((bucket) => (
                  <li
                    key={bucket.label}
                    className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3 text-sm"
                  >
                    <span className="text-muted-foreground">{bucket.label}</span>
                    <div className="h-3 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${(bucket.count / completion.enrolledCount) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="text-right font-medium">{bucket.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-center text-muted-foreground">
                {completion.lessonCount === 0
                  ? "This course has no lessons yet."
                  : "No enrolled students yet."}
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="quizzes-heading" className="mt-10">
        <h2 id="quizzes-heading" className="mb-4 text-lg font-semibold">
          Quizzes
        </h2>
        {quizzes.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center">
              <p className="text-muted-foreground">
                This course has no quizzes yet.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-left">Lesson</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">Avg first score</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">First-attempt pass rate</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">Avg attempts</th>
                      <th className="px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground text-right">Students passed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quizzes.map((quiz) => (
                      <tr
                        key={quiz.quizId}
                        className="border-b border-border last:border-0"
                      >
                        <td className="px-4 py-3 text-sm">
                          <div className="font-medium">{quiz.lessonTitle}</div>
                          <div className="text-xs text-muted-foreground">
                            {quiz.quizTitle}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right text-sm">
                          {formatPercent(quiz.firstAttemptAverageScore)}
                        </td>
                        <td className="px-4 py-3 text-right text-sm">
                          {formatPercent(quiz.firstAttemptPassRate)}
                        </td>
                        <td className="px-4 py-3 text-right text-sm">
                          {quiz.averageAttemptsPerStudent === null
                            ? "—"
                            : quiz.averageAttemptsPerStudent.toFixed(1)}
                        </td>
                        <td className="px-4 py-3 text-right text-sm font-medium">
                          {formatPercent(quiz.everPassedRate)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Only attempts by enrolled students count. Students passed is the share
          of all enrolled students who have passed the quiz at least once.
        </p>
      </section>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading course analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Course not found";
      message =
        "The course you're looking for doesn't exist or may have been removed.";
    } else if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Access denied";
      message =
        typeof error.data === "string"
          ? error.data
          : "You don't have permission to view these analytics.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/instructor">
            <Button variant="outline">My Courses</Button>
          </Link>
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
