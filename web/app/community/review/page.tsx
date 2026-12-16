import { pageMetadata } from "@/lib/metadata";
import Link from "next/link";
import {ArrowLeft} from "lucide-react";
import PublicationHeader from "@/components/PublicationHeader";
import PublicationFooter from "@/components/PublicationFooter";
import layout from "@/components/MorningBoard.module.css";
import {COMMUNITY_CONTACT} from "@/lib/community";
import PermissionForm from "./PermissionForm";
import s from "./review.module.css";

export const metadata = { robots: { index: false, follow: true }, ...pageMetadata("/community/review", "Volunteer a Bluesky Post for Review",
  "Review how permission works before sharing one public ETF post for a private comparison. No post is sent by this form.") };

export default function CommunityReview(){
  return <div className={layout.board}>
    <a href="#permission" className={layout.skip}>Skip to contribution</a>
    <PublicationHeader active="community" />
    <main id="permission" className={s.main} tabIndex={-1}>
      <Link className={s.back} href="/community"><ArrowLeft size={15}/> Market conversation</Link>
      <header>
        <div className={s.tag}>Community research</div>
        <h1>Help us read market language</h1>
        <p>Volunteer one public Bluesky post to help an independent reviewer check how our software understood your outlook.</p>
        <a className={s.explain} href="#post-privacy">How your post is used ↓</a>
      </header>
      <PermissionForm/>
      <aside className={s.privacy} id="post-privacy">
        <h2>What happens to your post</h2>
        <p>We check the original post, the reply and the account before review and again before scoring.
          The reviewer sees the words without your profile or the software’s answer. The wording itself may identify you.</p>
        <p>Permission lasts up to 23 hours. We keep private, anonymous totals after review.
          Each comparison requires at least ten different accounts for one ETF.
          This study gives your post no weight in the market forecast.</p>
        <p>To withdraw, delete either post or <a href={`mailto:${COMMUNITY_CONTACT}?subject=Withdraw%20Bluesky%20permission`}>contact us</a>.
          Deleting a reply can’t undo a completed anonymous tally. Your public posts and email remain separate from the review packet.</p>
      </aside>
    </main>
    <PublicationFooter/>
  </div>;
}
