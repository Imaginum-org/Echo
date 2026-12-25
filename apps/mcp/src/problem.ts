/** A problem the user can fix, explained in plain words. Tool calls return it as an error result. */
export class ToolProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolProblem";
  }
}
