import { Trash2, Pencil, ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { formatCurrency, formatDate } from "@/lib/format";
import type { Category, Transaction } from "@/lib/transactions-view";

/** One transaction in the list, with its category menu and edit and delete buttons. */
export function TransactionRow({
  tx,
  categories,
  onCategoryChange,
  onEdit,
  onDelete,
}: {
  tx: Transaction;
  categories: Category[];
  onCategoryChange: (txId: number, categoryId: number | null) => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (txId: number) => void;
}) {
  const amount = parseFloat(tx.amount);
  const isIncome = tx.type === "income";
  const isTransfer = tx.type === "transfer";
  return (
    <div className="flex items-center gap-3 px-3 sm:px-5 py-3.5 hover:bg-secondary/40 transition-colors group">
      <div
        className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex-shrink-0 flex items-center justify-center text-white text-base italic"
        style={{ backgroundColor: tx.category?.color ?? "#6aada6", fontFamily: "var(--font-playfair)" }}
      >
        {tx.description.charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{tx.description}</p>
        {tx.notes && (
          <p className="text-xs text-muted-foreground/70 truncate mt-0.5 italic">
            {tx.notes}
          </p>
        )}
        <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex items-center gap-0.5 group/cat">
                {tx.category ? (
                  <Badge
                    variant="secondary"
                    className="text-xs py-0 h-4 cursor-pointer hover:opacity-80 transition-opacity"
                    style={{
                      backgroundColor: tx.category.color + "22",
                      color: tx.category.color,
                      borderColor: tx.category.color + "44",
                    }}
                  >
                    {tx.category.name}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors border border-dashed border-border rounded px-1.5 py-0">
                    + category
                  </span>
                )}
                <ChevronDown className="w-2.5 h-2.5 text-muted-foreground/40 opacity-0 group-hover/cat:opacity-100 transition-opacity ml-0.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">
                Assign category
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {categories
                .filter((c) => c.type === tx.type)
                .map((cat) => (
                  <DropdownMenuItem
                    key={cat.id}
                    onClick={() => onCategoryChange(tx.id, cat.id)}
                    className="gap-2"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.name}
                    {tx.categoryId === cat.id && (
                      <span className="ml-auto text-primary">✓</span>
                    )}
                  </DropdownMenuItem>
                ))}
              {tx.categoryId && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => onCategoryChange(tx.id, null)}
                    className="text-muted-foreground"
                  >
                    Remove category
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="text-xs text-muted-foreground min-w-0 truncate flex-1">
            {tx.account?.name} · {formatDate(tx.date)}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1">
        <span
          className={`text-sm font-semibold tabular-nums ${
            isTransfer
              ? "text-muted-foreground"
              : isIncome
              ? "text-emerald-600"
              : "text-rose-500"
          }`}
        >
          {isTransfer ? "⇄ " : isIncome ? "+" : "-"}
          {formatCurrency(amount, tx.account?.currency ?? "USD")}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="hidden sm:inline-flex opacity-0 group-hover:opacity-100 h-7 w-7 text-muted-foreground hover:text-primary transition-all"
          onClick={() => onEdit(tx)}
        >
          <Pencil className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 h-7 w-7 text-muted-foreground hover:text-rose-500 transition-all"
          onClick={() => onDelete(tx.id)}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}
