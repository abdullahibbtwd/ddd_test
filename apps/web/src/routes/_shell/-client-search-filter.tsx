import { useCallback, useState } from "react";
import { useClientsControllerList } from "@/api/generated/clients/clients";
import { SearchSelect } from "@/components/search-select";

export type ClientSearchFilterProps = {
  /** Selected client id, or null. */
  value: string | null;
  /** Name shown while a client is selected (kept by the caller so it survives reloads). */
  label: string;
  onChange: (id: string | null, name: string) => void;
  placeholder: string;
  emptyMessage: string;
  className?: string;
  "data-testid"?: string;
  disabled?: boolean;
};

/** Task 24 (D19/D28): client picker for filter bars and forms — SearchSelect over `/api/clients`. */
export function ClientSearchFilter({
  value,
  label,
  onChange,
  placeholder,
  emptyMessage,
  className,
  disabled,
  "data-testid": testId,
}: ClientSearchFilterProps) {
  const [search, setSearch] = useState("");
  const clientsQuery = useClientsControllerList({
    page: 1,
    pageSize: 10,
    search: search.trim() || undefined,
  });
  const onSearch = useCallback((q: string) => setSearch(q), []);
  const options = (clientsQuery.data?.data.items ?? []).map((c) => ({
    id: c.id,
    label: c.name,
    sublabel: c.eik,
  }));
  return (
    <div className={className} data-testid={testId}>
      <SearchSelect
        value={value}
        displayLabel={label}
        onChange={(id, option) => onChange(id, option?.label ?? "")}
        onSearch={onSearch}
        options={options}
        placeholder={placeholder}
        loading={clientsQuery.isFetching}
        disabled={disabled}
        emptyMessage={emptyMessage}
      />
    </div>
  );
}
