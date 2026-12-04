# Founders' notes, 4 December 2026: ideas and integrations

**Not a plan.** This file records ideas the founders talked about. Do not build from it, and do not review code against it. What Crea builds is in `PLAN-m1.md`, `STACK.md` and `docs/designs/crea-team-hosting-platform.md`. An idea here becomes work only when the founder moves it into one of those files.

## What the notes confirm

These already match the product plan.

- **Host first.** Crea is for the people who put an event on, and it has to be easy for someone who is not technical.
- **Linear is the model, made simpler.** One workspace per organization. People propose, someone approves, and everyone sees what changed. No talk of pull requests or code on screen.
- **Crea is the one source of truth for an event.** The host makes changes in Crea, gets approval, publishes once, and sends the flyer out from there. Guests check in through Crea, and the host gets insights and a dashboard (M3 and M4).
- **Crea is not a design tool.** Hosts make flyers elsewhere and bring them in. No editing suite.
- **Most hosts will use little AI at first.**

## Where the founder landed, 4 December 2026

- **AI inside Crea: undecided.** Probably an integration later. Nothing changes now; `STACK.md` hard limit 1 stands.
- **Price per seat: worth looking into.** A clear revenue model. Look at what similar products charge before setting anything. Recorded under open question 1 in the product plan.
- **Integrations: broad before specific.** Connections that cover many platforms and AI assistants at once (such as Crea's own MCP) come before one-off connections to Slack, Canva or Figma, which are not needed at first.
- **Flyers start as uploads.** A host makes a flyer, downloads it and uploads it to Crea.

## Ideas for later, and where they would fit

| Idea | Where it would fit |
| --- | --- |
| Crea's own MCP, so a person's AI can read an event and propose changes | Already planned for M2. |
| The lead gets an email or notification when something needs approval | Email through Resend is planned for M2. |
| AI drafts approval emails, or seats come with AI credits for flyers or video | After the AI question above is decided. |
| Assign people and chat on an event, like comments on a Linear issue | With the activity history (M1, M2). |
| Updates where people already are, such as Slack | Later, possibly through the MCP. |
| Several people working on one event at the same time | Open question 3 in the product plan. |
| Generated flyers, possibly trained on a host's past flyers | Parked in `TODOS.md`. |
| The same propose, approve, publish loop for work other than events | Far future. |

## The notes as written

> Crea
>
> Let's review what we talked about. What did we talk about? We just talked about how we want to make the hosting host-first. We want to make our platform host-first and make it really usable for the average person. It's like a linear, but with more usability and focused on events.
>
> At a certain point, if we create the proper infrastructure, it doesn't necessarily just have to be an events thing. It can be a lot of different things. It could be for content creation or whatever it is, because it's basically taking pull requests for different modifications and then having that in a shared space where you can then see the modifications:
> - Applications being put onto the actual event or whatever it is that you're changing
> - Being able to hook up MCPs or AIs into the actual platform itself
> - Having our own MCP so the AI can access that and then make changes through the AI system
>
> You also have a platform that's shareable between other people. They can work on a project at the same time, possibly. Once you finish a project, if you need approval from someone in order to post it, you can automatically send it from the platform. You can send an automatic email, maybe a customized message or something if you need to. That can be quickly made with an AI that we use through Cloudflare Gateway. We use a really cheap model that's just, "Boom, draft an email for me, send it out," or the person who's the lead just gets a notification.
>
> For the revenue model, we were talking about enterprise seats. They would pay a certain amount, and then for every extra seat, they would get certain amounts of credits that they could generate things with. Maybe we could hook it up to Higgsfield or something like that, or AI in general that is used on the platform. Also, they pay for every seat, so that's a revenue and monetization model.
>
> We want to make sure that this is usable for the average person and that we don't go too above and beyond here. What we need to do, starting out at least, is this: I think for the most part, most people are not going to use too much AI. They're not going to be using a ton of it for events, event creation, or even with help with idea creations or whatever.
>
> Maybe that comes later if we prove it within our validation stages, where they're like, "Oh, I need more tokens. I need more, right? I need more AI. Would you use AI for this? Yeah," or if the scope changes, or the business model, this model, or scale is different. I think that's where that would come in.
>
> I think it's a good idea, but for our purposes, we don't need it to be that complex or at the time. I think when we looked at Linear, we saw that you could put issues, make pull requests, make new projects, and make workspaces. You can have files, basically just sort of talking about issues in plain language, almost like a Markdown file with AI that you can write out yourself, or you can have an agent do it.
>
> I feel like that system is very good. It just needs to be simplified, like we're saying, down to something that people would actually use in a system, like a group system, that isn't super complicated for someone who isn't necessarily tech savvy or knows anything about pull requests, coding, or anything.
>
> I think Linear is the base model that we want to use. We want to be able to assign people different things. We want to have ads where you can add people in chats. You have this chat function that sort of goes through the whole thing if you want it, but is also accessible outside of Linear because most people aren't spending a lot of time in Linear. They're using their AI through Slack or something to get Linear updates. We'll have to think about that and how much we expect people to actually be on the platform in general, or how much integrations
>
> It would be like a host makes changes, and you have one organization, or they make changes within an organization. You get approval, and then you would have our application be the one source of truth for where they post the event, where they can make changes to an event, and they send out the flyer. That goes back to us, and people can check in. You get insights, and you also have a dashboard.
>
> That's basically what we're looking at for the simple business product, at least through events. Is there anything else you need to add? I don't think so.
>
> Okay, that's basically a summary of our conversation. This is not necessarily a creation, right? It's not like you're creating posters or whatever necessarily on the event app itself, right? You can import things, and you can get insights, and maybe you can change some things, but this won't be a super robust artistic app. I think that should be made clear.
>
> You could do import from Figma or Canva. That's possible too. You can import immediately from Canva as the flyer and stuff. You can generate AI. What if you could train the model on previous flyers or whatever that you've used, right, and then you can tell it, "Generate this using these things," right? I think that would be good, but it sounds a bit complicated, maybe eventually, not in the MVP, right?
>
> Because I think most hosts will eventually just be making it in Canva anyway, and we wouldn't want to have an editing suite in it as of the beginning. At some point, that might be a good thing to look into. Is that it? Is it? Okay.
