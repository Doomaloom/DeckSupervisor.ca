export type RequestOptions = Omit<RequestInit, "body"> & {
    body?: unknown;
};

export async function request<T>(path: string, options?: RequestOptions): Promise<T> {
    const response = await fetch(path, {
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            ...(options?.headers ?? {}),
        },
        ...options,
        body: options?.body === undefined
            ? undefined
            : JSON.stringify(options.body),
    });

    if (!response.ok) {
        const message = await response.text();
        throw new Error(message || "Request failed");
    }

    if (response.status === 204) {
        return undefined as T;
    }

    return (await response.json()) as T;
}
