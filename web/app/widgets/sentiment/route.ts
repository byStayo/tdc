import { sentimentResponse } from "@/lib/hosted-sentiment-frame";

export function GET(request: Request) {
  return sentimentResponse(new URL(request.url).search);
}
