declare module "fast-formula-parser" {
  export interface FormulaCellPosition {
    sheet?: string;
    row: number;
    col: number;
  }

  export interface FormulaRangeReference {
    sheet?: string;
    from: {
      row: number | null;
      col: number | null;
    };
    to: {
      row: number | null;
      col: number | null;
    };
  }

  export type FormulaVariableReference =
    | {
        sheet?: string;
        row: number;
        col: number;
      }
    | {
        sheet?: string;
        from: { row: number; col: number };
        to: { row: number; col: number };
      };

  export class FormulaError extends Error {
    readonly error: string;
    constructor(error: string, msg?: string, details?: unknown);
    static readonly DIV0: FormulaError;
    static readonly NA: FormulaError;
    static readonly NAME: FormulaError;
    static readonly NULL: FormulaError;
    static readonly NUM: FormulaError;
    static readonly REF: FormulaError;
    static readonly VALUE: FormulaError;
    static readonly errorMap: Map<string, FormulaError>;
    static ERROR(msg?: string, details?: unknown): FormulaError;
  }

  export interface SSFModule {
    format(
      fmt: string | number,
      value: unknown,
      options?: { date1904?: boolean }
    ): string;
  }

  export interface FormulaParserConfig {
    functions?: Record<string, (...args: unknown[]) => unknown>;
    functionsNeedContext?: Record<
      string,
      (context: unknown, ...args: unknown[]) => unknown
    >;
    onVariable?: (
      name: string,
      sheetName?: string,
      position?: FormulaCellPosition
    ) => FormulaVariableReference | null;
    onCell?: (ref: FormulaCellPosition) => unknown;
    onRange?: (ref: FormulaRangeReference) => unknown[][];
  }

  class FormulaParser {
    constructor(config?: FormulaParserConfig, isTest?: boolean);
    parse(
      inputText: string,
      position?: FormulaCellPosition,
      allowReturnArray?: boolean
    ): unknown;
    static readonly MAX_ROW: number;
    static readonly MAX_COLUMN: number;
    static readonly FormulaError: typeof FormulaError;
    static readonly SSF: SSFModule;
  }

  export default FormulaParser;
}
