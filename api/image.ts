type VercelRequest = {
  query: Record<string, string | string[] | undefined>;
};

type VercelResponse = {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => VercelResponse;
  send: (body: unknown) => VercelResponse;
  setHeader: (name: string, value: string) => VercelResponse;
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const rawUrl = req.query.url;

  if (!rawUrl || typeof rawUrl !== "string") {
    return res.status(400).json({ error: "Missing image URL" });
  }

  try {
    const decodedUrl = decodeURIComponent(rawUrl);

    if (!/^https?:\/\//i.test(decodedUrl)) {
      return res.status(400).json({ error: "Invalid URL" });
    }

    const response = await fetch(decodedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        Referer: "https://praisefmnews.vercel.app/",
      },
    });

    if (!response.ok) {
      return res.status(response.status).send("Failed to fetch image");
    }

    const contentType = response.headers.get("content-type") || "image/jpeg";
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).send(buffer);
  } catch (error) {
    return res.status(500).json({ error: "Image proxy failed" });
  }
}