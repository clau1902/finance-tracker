import { Search, X, FilterX, CalendarRange, Zap } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DATE_PRESETS, type Account, type Category } from "@/lib/transactions-view";

export interface FilterValues {
  search: string;
  typeFilter: string;
  categoryFilter: string;
  accountFilter: string;
  fromDate: string;
  toDate: string;
}

/** The search box, the selectors, the date range and its quick ranges. The page owns the values. */
export function TransactionFilters({
  values,
  onChange,
  categories,
  accounts,
  hasActiveFilters,
  onClear,
}: {
  values: FilterValues;
  onChange: (patch: Partial<FilterValues>) => void;
  categories: Category[];
  accounts: Account[];
  hasActiveFilters: boolean;
  onClear: () => void;
}) {
  const { search, typeFilter, categoryFilter, accountFilter, fromDate, toDate } = values;
  return (
    <div className="flex gap-3 flex-wrap items-center">
      <div className="relative flex-1 min-w-48">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search transactions..."
          className="pl-9"
        />
        {search && (
          <button
            onClick={() => onChange({ search: "" })}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <Select value={typeFilter} onValueChange={(v) => onChange({ typeFilter: v })}>
        <SelectTrigger className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All types</SelectItem>
          <SelectItem value="income">Income</SelectItem>
          <SelectItem value="expense">Expense</SelectItem>
          <SelectItem value="transfer">Transfer</SelectItem>
        </SelectContent>
      </Select>
      <Select value={categoryFilter} onValueChange={(v) => onChange({ categoryFilter: v })}>
        <SelectTrigger className="w-44">
          <SelectValue placeholder="All categories" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All categories</SelectItem>
          {categories.map((c) => (
            <SelectItem key={c.id} value={String(c.id)}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={accountFilter} onValueChange={(v) => onChange({ accountFilter: v })}>
        <SelectTrigger className="w-40">
          <SelectValue placeholder="All accounts" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All accounts</SelectItem>
          {accounts.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>
              <span className="flex items-center gap-1.5">
                {a.name}
                {a.externalAccountId && (
                  <Zap className="w-3 h-3 text-primary flex-shrink-0" />
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Date range */}
      <div className="flex items-center gap-1.5">
        <CalendarRange className="w-4 h-4 text-muted-foreground flex-shrink-0" />
        <Input
          type="date"
          value={fromDate}
          onChange={(e) => onChange({ fromDate: e.target.value })}
          className="w-36 h-9 text-sm"
          title="From date"
        />
        <span className="text-muted-foreground text-xs">–</span>
        <Input
          type="date"
          value={toDate}
          onChange={(e) => onChange({ toDate: e.target.value })}
          className="w-36 h-9 text-sm"
          title="To date"
        />
      </div>
      <div className="flex gap-1.5 flex-wrap">
        {DATE_PRESETS.map((preset) => (
          <button
            key={preset.label}
            onClick={() => {
              const r = preset.getRange();
              onChange({ fromDate: r.from, toDate: r.to });
            }}
            className="text-xs px-2 py-1 rounded-md border border-border/60 bg-secondary/60 hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            {preset.label}
          </button>
        ))}
      </div>
      {hasActiveFilters && (
        <Button variant="ghost" size="sm" onClick={onClear} className="gap-1.5 text-muted-foreground hover:text-foreground">
          <FilterX className="w-3.5 h-3.5" />
          Clear
        </Button>
      )}
    </div>
  );
}
