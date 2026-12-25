// What `record.ts` is told to do. Apart, so that the test can name it without the drivers' types.
export interface Script {
  readonly driver: "pg" | "mysql2" | "mariadb";
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  /** `login`: connect and leave. `text`, `binary`: one query in that form. Absent: the whole script. */
  readonly only?: "login" | "text" | "binary";
  readonly application: string;
  readonly statement: string;
  readonly parameter: string;
  readonly cell: string;
  readonly literal: string;
  readonly duplicate: string;
  readonly cast: string;
  readonly notice: string;
  readonly column: string;
}
