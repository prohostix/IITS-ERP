import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PaginationState {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface PaginationBarProps {
  pagination: PaginationState;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export function PaginationBar({ pagination, onPageChange, className = '' }: PaginationBarProps) {
  const { page, limit, total, totalPages } = pagination;
  if (total <= 0) return null;

  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);

  return (
    <div className={`flex items-center justify-between gap-3 py-3 px-1 text-sm text-muted-foreground ${className}`}>
      <span>
        Showing <strong className="text-foreground">{start}</strong>–<strong className="text-foreground">{end}</strong> of{' '}
        <strong className="text-foreground">{total}</strong>
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          Prev
        </Button>
        <span className="text-xs font-medium px-2">
          Page {page} of {Math.max(1, totalPages)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ChevronRight className="h-4 w-4 ml-1" />
        </Button>
      </div>
    </div>
  );
}
