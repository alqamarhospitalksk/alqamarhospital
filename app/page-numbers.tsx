"use client";

import { Button } from "@chakra-ui/react";

// At most this many page buttons are drawn, however many pages a table has; Previous/Next beside them (and
// pressing the last number shown) move the window along.
const MAX_PAGE_BUTTONS = 5;

// The page numbers to show: the current page in the middle, or as near as the first/last page allows.
export function pageWindow(page: number, pageCount: number) {
  const size = Math.min(MAX_PAGE_BUTTONS, pageCount);
  const first = Math.min(Math.max(1, page - Math.floor(size / 2)), pageCount - size + 1);
  return Array.from({ length: size }, (_, index) => first + index);
}

export function PageNumbers({ page, pageCount, onPageChange }: { page: number; pageCount: number; onPageChange: (page: number) => void }) {
  return (
    <>
      {pageWindow(page, pageCount).map((p) => (
        <Button
          key={p}
          size="sm"
          variant={p === page ? "solid" : "outline"}
          bg={p === page ? "#123d3b" : undefined}
          color={p === page ? "white" : undefined}
          aria-label={`Page ${p} of ${pageCount}`}
          aria-current={p === page ? "page" : undefined}
          onClick={() => onPageChange(p)}
        >
          {p}
        </Button>
      ))}
    </>
  );
}
