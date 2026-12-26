import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { flushLibrary, readLibrary, rememberVisit, saveLibrary } from "./library.ts";

class MemoryStorage {
	readonly data = new Map<string, string>();
	getCount = 0;
	setCount = 0;

	getItem(key: string) {
		this.getCount += 1;
		return this.data.get(key) ?? null;
	}

	setItem(key: string, value: string) {
		this.setCount += 1;
		this.data.set(key, value);
	}

	removeItem(key: string) {
		this.data.delete(key);
	}

	clear() {
		this.data.clear();
	}
}

describe("library", () => {
	let storage: MemoryStorage;
	const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

	beforeEach(() => {
		storage = new MemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: storage,
		});
	});

	afterEach(() => {
		flushLibrary();
		if (originalStorage) {
			Object.defineProperty(globalThis, "localStorage", originalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	test("exposes rememberVisit immediately via readLibrary while coalescing storage writes", (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const userId = "user-coalesce";

		rememberVisit(userId, {
			id: "deck-1",
			file: "slides.md",
			line: 1,
			slide: 1,
			total: 2,
			opened: 100,
		});
		rememberVisit(userId, {
			id: "deck-1",
			file: "slides.md",
			line: 5,
			slide: 2,
			total: 2,
			opened: 200,
		});

		const immediate = readLibrary(userId);
		assert.equal(immediate.visits.length, 1);
		assert.equal(immediate.visits[0]?.slide, 2);
		assert.equal(immediate.visits[0]?.total, 2);
		assert.equal(storage.setCount, 0);

		t.mock.timers.tick(500);
		assert.equal(storage.setCount, 1);
		const persisted = JSON.parse(storage.data.get(`marp-collab:library:${userId}`) ?? "null");
		assert.equal(persisted.visits[0].slide, 2);
	});

	test("saveLibrary flushes pending visits synchronously to storage", (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const userId = "user-save";

		rememberVisit(userId, {
			id: "deck-2",
			file: "slides.md",
			line: 5,
			slide: 2,
			total: 2,
			opened: 300,
		});
		assert.equal(storage.setCount, 0);

		saveLibrary(userId, { stars: ["deck-2"], view: "table" });
		assert.equal(storage.setCount, 1);

		const persisted = JSON.parse(storage.data.get(`marp-collab:library:${userId}`) ?? "null");
		assert.deepEqual(persisted.stars, ["deck-2"]);
		assert.equal(persisted.view, "table");
		assert.equal(persisted.visits[0].slide, 2);

		t.mock.timers.tick(500);
		assert.equal(storage.setCount, 1);
	});

	test("flushLibrary persists pending visits immediately", (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const userId = "user-flush";

		rememberVisit(userId, {
			id: "deck-3",
			file: "slides.md",
			line: 3,
			slide: 1,
			total: 3,
			opened: 400,
		});
		assert.equal(storage.setCount, 0);

		flushLibrary(userId);
		assert.equal(storage.setCount, 1);
		t.mock.timers.tick(500);
		assert.equal(storage.setCount, 1);
	});
});
