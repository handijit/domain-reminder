/**
 * Runs a host callback now and answers its outcome as a promise: one that throws, or answers no
 * promise at all, is handled like one that rejects or resolves.
 */
const attempt = (work: () => unknown): Promise<unknown> => {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(
      error instanceof Error ? error : new Error(String(error))
    );
  }
};

export { attempt };
