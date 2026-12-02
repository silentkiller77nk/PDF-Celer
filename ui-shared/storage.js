const memory = new Map();

export const storage = {
  get(key, fallback = null) {
    return memory.has(key) ? memory.get(key) : fallback;
  },
  set(key, value) {
    memory.set(key, value);
  },
  remove(key) {
    memory.delete(key);
  }
};
