import { Link, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import { getInstructorSummary } from "~/services/analyticsService";
import { formatCents } from "~/lib/utils";
import { CourseStatusBadge } from "~/components/course-status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  AlertTriangle,
  BarChart3,
  DollarSign,
  GraduationCap,
  UserCheck,
  Users,
} from "lucide-react";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "How your courses are doing" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId } = await requireInstructorOrAdmin(request);

  // Scoped to the current user's own courses, even for admins.
  return getInstructorSummary(userId);
}

// Floor so 199 of 200 shows 99%, not 100%.
function formatPercent(rate: number | null) {
  return rate === null ? "—" : `${Math.floor(rate * 100)}%`;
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

const headerCell =
  "px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground";

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { totalEnrollments, uniqueStudents, totalGrossEarnings, courses } =
    loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          How all of your courses are doing
        </p>
      </div>

      {courses.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <BarChart3 className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No courses yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Analytics will appear here once you've created a course.
          </p>
          <Link to="/instructor/new" className="mt-4">
            <Button>
              <GraduationCap className="mr-2 size-4" />
              Create Course
            </Button>
          </Link>
        </div>
      ) : (
        <>
          <section aria-labelledby="totals-heading">
            <h2 id="totals-heading" className="sr-only">
              Totals
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <StatCard
                label="Total enrollments"
                value={totalEnrollments}
                icon={<Users className="size-4 text-muted-foreground" />}
                hint="Across published and archived courses"
              />
              <StatCard
                label="Unique students"
                value={uniqueStudents}
                icon={<UserCheck className="size-4 text-muted-foreground" />}
                hint="Each student counted once, however many courses they take"
              />
              <StatCard
                label="Gross earnings"
                value={formatCents(totalGrossEarnings)}
                icon={<DollarSign className="size-4 text-muted-foreground" />}
                hint="All purchases, after regional pricing"
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Draft courses are listed below but left out of these totals.
            </p>
          </section>

          <section aria-labelledby="courses-heading" className="mt-10">
            <h2 id="courses-heading" className="mb-4 text-lg font-semibold">
              Courses
            </h2>
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border bg-muted/50">
                        <th className={`${headerCell} text-left`}>Course</th>
                        <th className={`${headerCell} text-left`}>Status</th>
                        <th className={`${headerCell} text-right`}>Enrollments</th>
                        <th className={`${headerCell} text-right`}>Earnings</th>
                        <th className={`${headerCell} text-right`}>Completion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {courses.map((course) => (
                        <tr
                          key={course.id}
                          className="border-b border-border last:border-0 hover:bg-muted/30"
                        >
                          <td className="px-4 py-3 text-sm font-medium">
                            <Link
                              to={`/instructor/${course.id}/analytics`}
                              className="hover:text-primary hover:underline"
                            >
                              {course.title}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-sm">
                            <CourseStatusBadge status={course.status} />
                          </td>
                          <td className="px-4 py-3 text-right text-sm">
                            {course.enrollmentCount}
                          </td>
                          <td className="px-4 py-3 text-right text-sm">
                            {formatCents(course.grossEarnings)}
                          </td>
                          <td className="px-4 py-3 text-right text-sm font-medium">
                            {formatPercent(course.completionRate)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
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
          : "You don't have permission to view analytics.";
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
          <Link to="/courses">
            <Button variant="outline">Browse Courses</Button>
          </Link>
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
