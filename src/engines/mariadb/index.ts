import { familyEngine } from "../mysql-family/index.ts";

export const mariadb = familyEngine({ id: "mariadb", profile: { collation: 45 } });
