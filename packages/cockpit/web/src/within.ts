// What a promise gives when it settles within `ms`, else that it is late (it goes on, and may still settle).
export function within<T>(promise: Promise<T>, ms: number): Promise<{ late: false; value: T } | { late: true }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ late: true }), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve({ late: false, value });
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
