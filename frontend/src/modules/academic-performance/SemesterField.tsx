import { ChevronDown } from "lucide-react";
import type { Semester } from "./model";

type Props = {
  id: string;
  semesters: readonly Semester[];
  value: string;
  placeholder?: string;
  onChange: (id: string) => void;
};

export function SemesterField({ id, semesters, value, placeholder = "Выберите семестр", onChange }: Props) {
  const selected = semesters.find(item => item.id === value);
  return (
    <div className="select-field semester-field">
      <label htmlFor={id}>Семестр</label>
      <div className="semester-control">
        <span aria-hidden="true" className="semester-value">{selected?.label ?? placeholder}</span>
        <span aria-hidden="true" className="semester-arrow"><ChevronDown size={18} /></span>
        <select id={id} value={selected?.id ?? ""} onChange={event => onChange(event.target.value)}>
          {!selected && <option value="" disabled>{placeholder}</option>}
          {semesters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </div>
    </div>
  );
}
