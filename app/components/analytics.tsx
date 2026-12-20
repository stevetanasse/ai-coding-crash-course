import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";

// Shared pieces of the instructor analytics pages.

// Floor so 199 of 200 shows 99%, not 100%.
export function formatPercent(rate: number | null) {
  return rate === null ? "—" : `${Math.floor(rate * 100)}%`;
}

export function StatCard({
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
