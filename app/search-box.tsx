"use client";

import { Button, HStack, Input } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMagnifyingGlass, faXmark } from "@fortawesome/free-solid-svg-icons";

// The search field above a list table: magnifier, text box and a clear button once something is typed.
// Pages filter their own rows with `matchesSearch` and reset their pagination in `onChange`.
export function SearchBox({ value, onChange, placeholder, width = { base: "full", md: "340px" } }: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  width?: string | Record<string, string>;
}) {
  return (
    <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" px="3" h="40px" w={width}>
      <FontAwesomeIcon icon={faMagnifyingGlass} color="#77908b" />
      <Input variant="flushed" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && (
        <Button size="xs" variant="ghost" color="#77908b" aria-label="Clear search" onClick={() => onChange("")}>
          <FontAwesomeIcon icon={faXmark} />
        </Button>
      )}
    </HStack>
  );
}

// True when any of the row's values contains the typed text (case ignored). An empty search matches every row.
export function matchesSearch(search: string, values: (string | number | null | undefined)[]) {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) => value != null && String(value).toLowerCase().includes(needle));
}

// The search for a table PDF's filter line, e.g. 'Search: "panadol"', or "" when nothing is typed.
export function searchFilterLabel(search: string) {
  return search.trim() ? `Search: "${search.trim()}"` : "";
}
