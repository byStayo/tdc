type Source = { url:string; attribution:string };

export function includesSentiSense(source:Source) {
  return source.url.startsWith("https://sentisense.ai/") || /\bSentiSense\b/i.test(source.attribution);
}

export function SentiSenseNotice({className}:{className?:string}) {
  return <p className={className}>
    <strong>SentiSense</strong> data is for information only and provides no financial advice.
    Check independent sources before making any investment decision.
  </p>;
}
