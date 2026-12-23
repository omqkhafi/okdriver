import { familyEngine } from "../mysql-family/index.ts";

export const mysql = familyEngine({ id: "mysql", profile: { collation: 255 } });
