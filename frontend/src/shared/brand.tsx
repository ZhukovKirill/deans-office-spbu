import { Link } from "react-router-dom";

export function Brand({ to = "/", onClick }: { to?: string; onClick?: () => void }) {
  return (
    <Link to={to} className="brand" onClick={onClick}>
      <span className="brand-mark">
        <svg
          aria-hidden="true"
          viewBox="0 0 32 32"
          fill="none"
          focusable="false"
        >
          <path
            d="M3.5 10.5 16 4.25l12.5 6.25L16 16.75 3.5 10.5Z"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
          <path
            d="M8 13v6.5c4.8 3.45 11.2 3.45 16 0V13"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
          <path
            d="M28.5 10.75v8.5"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="2"
          />
          <circle cx="28.5" cy="21.25" r="1.25" fill="currentColor" />
        </svg>
      </span>
      Деканат
    </Link>
  );
}
export function PrototypeNotice() {
  return (
    <p className="prototype-notice">Конкурсный концепт, не официальный сайт</p>
  );
}
