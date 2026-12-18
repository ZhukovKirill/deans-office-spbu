import { Link } from "react-router-dom";

export function Brand({ to = "/", onClick }: { to?: string; onClick?: () => void }) {
  return (
    <Link to={to} className="brand" onClick={onClick}>
      <img src="/logo-big.svg" width="277" height="80" alt="Санкт-Петербургский государственный университет" />
    </Link>
  );
}
