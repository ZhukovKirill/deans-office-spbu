import type { FrontendModule } from "../../shared/module";
import { Page } from "./Page";
export const requestsModule: FrontendModule = {
  id: "requests",
  pages: [
    { area: "student", path: "requests", title: "Заявки", Page },
  ],
};
