import type { DatabaseSync } from "node:sqlite";

import {
  CompiledQuery,
  createQueryId,
  type DatabaseConnection,
  type Driver,
  IdentifierNode,
  type QueryCompiler,
  RawNode,
  type TransactionSettings,
} from "kysely";

import Mutex from "./mutex.js";
import NodeSqliteConnection from "./node-sqlite-connection.js";

class NodeSqliteDriver implements Driver, AsyncDisposable {
  #args: ConstructorParameters<typeof DatabaseSync>;
  #connection: NodeSqliteConnection | undefined;
  #mutex = new Mutex();

  constructor(...args: ConstructorParameters<typeof DatabaseSync>) {
    this.#args = args;
  }

  get connection() {
    if (typeof this.#connection === "undefined")
      throw new Error("Database was not initialized. Run `init` first");
    return this.#connection;
  }

  async acquireConnection() {
    await this.#mutex.lock();
    return this.connection;
  }

  async beginTransaction(
    connection: NodeSqliteConnection,
    _settings: TransactionSettings,
  ) {
    await connection.executeQuery(CompiledQuery.raw("BEGIN"));
  }
  async commitTransaction(connection: DatabaseConnection) {
    await connection.executeQuery(CompiledQuery.raw("COMMIT"));
  }

  async destroy(): Promise<void> {
    this.#connection?.[Symbol.dispose]();
  }

  async [Symbol.asyncDispose]() {
    await this.destroy();
  }

  async init(): Promise<void> {
    this.#connection = new NodeSqliteConnection(...this.#args);
  }

  async releaseConnection(_connection: DatabaseConnection): Promise<void> {
    this.#mutex.unlock();
  }

  async releaseSavepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler["compileQuery"],
  ) {
    await connection.executeQuery(
      compileQuery(
        savepointCommand("RELEASE SAVEPOINT", savepointName),
        createQueryId(),
      ),
    );
  }

  async rollbackToSavepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler["compileQuery"],
  ) {
    await connection.executeQuery(
      compileQuery(
        savepointCommand("ROLLBACK TO SAVEPOINT", savepointName),
        createQueryId(),
      ),
    );
  }

  async rollbackTransaction(connection: DatabaseConnection) {
    await connection.executeQuery(CompiledQuery.raw("ROLLBACK"));
  }

  async savepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler["compileQuery"],
  ) {
    await connection.executeQuery(
      compileQuery(
        savepointCommand("SAVEPOINT", savepointName),
        createQueryId(),
      ),
    );
  }
}

const savepointCommand = (
  command: "SAVEPOINT" | "RELEASE SAVEPOINT" | "ROLLBACK TO SAVEPOINT",
  savepointName: string,
): RawNode =>
  RawNode.createWithChildren([
    RawNode.createWithSql(command),
    IdentifierNode.create(savepointName),
  ]);

export default NodeSqliteDriver;
