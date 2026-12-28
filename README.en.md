# Idobata

[日本語](./README.md) | English

**Idobata is open-source software for collecting opinions through one-on-one conversations with an AI, and organizing them into questions a group can discuss together.**

The name comes from *idobata kaigi* (井戸端会議), a chat among neighbors around the well. It is developed in Japan by [Digital Democracy 2030](https://dd2030.org/en/).

For use cases and help finding the right application for your purpose, see the [Idobata page on dd2030.org](https://dd2030.org/en/idobata/).

> This page is a short introduction, not a full translation of the [Japanese README](./README.md). The documents it links to are in Japanese unless noted.

## How it works

1. An organizer sets a topic.
2. Each participant talks with an AI about it, in their own words.
3. The AI extracts short statements of *problems* and *solutions* from the conversations.
4. When the organizer asks for it, the AI turns the collected problems into *key questions* ("How might we…?").
5. For each question, it summarizes where people agree and where they differ.

It is meant to give a group a starting point for discussion in a short time. It does not vote or decide, and the counts it shows are not a measure of support.

![A question page: the question at the top, other participants' opinions, a summary of points of agreement, and the AI chat on the right](./docs/images/vision-question-page.png)

*A question page in Idobata Vision, about bus services in a fictional city. The opinions are sample data. The question asks how everyone can get around when they need to, including late at night. Below it are other participants' opinions and an AI-generated summary that starts with the points of agreement. The AI chat is on the right.*

## Where it has been used

- **Cybozu (a software company)**: about 50 employees each chatted with an AI for five minutes about using AI at work. Minutes later they were looking at six key questions, with the points of agreement and disagreement on each.
- **Wakayama Prefecture**: "Wakayama Talk", a version adapted for residents, had 533 users in a trial of about one month.

See [more use cases, with sources](https://dd2030.org/en/idobata/case) (in English).

## Can I use it in English?

**Not out of the box.** The screens are in Japanese, and the prompts tell the AI to write its output in Japanese.

We expect it to work in English once the prompts are changed to English, but we have not tested this yet. Some prompts can be edited in the admin screen; others, including the instruction to extract opinions in Japanese, are in the [backend source code](./vision/idea-discussion/backend). The text on the screens would need to be translated separately.

In the future, Idobata might also help people who speak different languages take part in the same discussion. This is an idea, not something we have built or scheduled.

If you would like to try Idobata in another language, or have already tried, please [open an issue](https://github.com/digitaldemocracy2030/idobata/issues). **Issues in English are welcome.** It helps to know what kind of discussion you have in mind and which language you need.

## Try it

You need Docker and an [OpenRouter](https://openrouter.ai/) API key.

```bash
git clone https://github.com/digitaldemocracy2030/idobata.git
cd idobata
cp .env.template .env   # set JWT_SECRET, SYSTEM_CONFIG_ENCRYPTION_KEY and ADMIN_BOOTSTRAP_TOKEN
docker compose up --build -d frontend idea-backend mongo admin
```

Next, create the first administrator and register your API key in the admin screen. The steps are in the quick start of the [development setup guide](./docs/development-setup.md).

## Learn more

- [Holding a session](./docs/hosting-a-session.md): a guide for organizers
- [Running it in production](./docs/production-setup.md)
- [Contributing guide](./docs/CONTRIBUTING.md): code contributions require agreeing to the [CLA](./CLA.md)
- [Idobata Policy](https://github.com/digitaldemocracy2030/idobata-policy): a separate application for reading a published document with an AI and proposing changes to it as GitHub pull requests

This repository contains **Idobata Vision**, the application described above.

## License

[GPL-3.0](./LICENSE)
