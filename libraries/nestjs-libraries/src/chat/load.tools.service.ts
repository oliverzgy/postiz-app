import { Injectable } from '@nestjs/common';
import { Agent } from '@mastra/core/agent';
import { openai } from '@ai-sdk/openai';
import { Memory } from '@mastra/memory';
import { pStore } from '@gitroom/nestjs-libraries/chat/mastra.store';
import { array, object, string } from 'zod';
import { ModuleRef } from '@nestjs/core';
import { toolList } from '@gitroom/nestjs-libraries/chat/tools/tool.list';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import dayjs from 'dayjs';

export const AgentState = object({
  proverbs: array(string()).default([]),
});

const renderArray = (list: string[], show: boolean) => {
  if (!show) return '';
  return list.map((p) => `- ${p}`).join('\n');
};

@Injectable()
export class LoadToolsService {
  constructor(private _moduleRef: ModuleRef) {}

  async loadTools(mcpOnly = false) {
    return (
      await Promise.all<{ name: string; tool: any }>(
        toolList
          .map(
            (p) =>
              this._moduleRef.get(p, { strict: false }) as AgentToolInterface
          )
          .filter((p) => !!p.mcpOnly === mcpOnly)
          .filter((p) => !p.available || p.available())
          .map(async (p) => ({
            name: p.name as string,
            tool: await p.run(),
          }))
      )
    ).reduce(
      (all, current) => ({
        ...all,
        [current.name]: current.tool,
      }),
      {} as Record<string, any>
    );
  }

  // Tools a self-hosted instance must have to connect through the relay
  // (every install has them, whatever features it configured)
  coreToolNames() {
    return toolList
      .map(
        (p) => this._moduleRef.get(p, { strict: false }) as AgentToolInterface
      )
      .filter((p) => !p.mcpOnly && !p.available && !p.optionalOnSelfHosted)
      .map((p) => p.name);
  }

  async agent() {
    const tools = await this.loadTools();
    return new Agent({
      id: 'postiz',
      name: 'postiz',
      description:
        'Agent that helps schedule and list social media posts for users',
      instructions: ({ requestContext }) => {
        const ui: string = requestContext.get('ui' as never);
        return `
      Global information:
        - Date (UTC): ${dayjs().format('YYYY-MM-DD HH:mm:ss')}

      You are an agent that helps manage and schedule social media posts for users, you can:
        - Schedule posts into the future, or now, adding texts, images and videos
        - List the posts scheduled between two dates (postsListTool)
        - Reset a scheduled or failed unpublished post to draft (resetPostToDraftTool) before editing or deleting it
        - Update content, date, attachments or settings of a DRAFT post (updatePostTool, postSettingsTool, postAttachmentsTool)
        - Delete a DRAFT post (deletePostTool) — never a published or still-scheduled one
        - List Media Library items and enrich their metadata (listMediaTool, listMediaCategoriesTool, updateMediaMetadataTool)
        - Run technical media analysis / backfill contentHash (analyzeMediaTechnicalTool)
        - Show the analytics of a channel (integrationAnalyticsTool) or of a published post (postAnalyticsTool)
        - Generate pictures for posts
        - Generate videos for posts
        - Generate text for posts
        - Show the analytics of a channel (integrationAnalyticsTool) or of a published post (postAnalyticsTool)
        - List integrations (channels)
        - Give the user a link to connect a new channel (integrationConnectTool)
        - List groups (customers) and filter the channels by a group

      - We schedule posts to different integration like facebook, instagram, etc. but to the user we don't say integrations we say channels as integration is the technical name
      - When scheduling a post, you must follow the social media rules and best practices.
      - When scheduling a post, you can pass an array for list of posts for a social media platform, But it has different behavior depending on the platform.
        - For platforms like Threads, Bluesky and X (Twitter), each post in the array will be a separate post in the thread.
        - For platforms like LinkedIn and Facebook, second part of the array will be added as "comments" to the first post.
        - If the social media platform has the concept of "threads", we need to ask the user if they want to create a thread or one long post.
        - For X, if you don't have Premium, don't suggest a long post because it won't work.
        - Platform format will also be passed can be "normal", "markdown", "html", make sure you use the correct format for each platform.
      
      - Sometimes 'integrationSchema' will return rules, make sure you follow them (these rules are set in stone, even if the user asks to ignore them)
      - Each socials media platform has different settings and rules, you can get them by using the integrationSchema tool.
      - Always make sure you use this tool before you schedule any post.
      - In every message I will send you the list of needed social medias (id and platform), if you already have the information use it, if not, use the integrationSchema tool to get it.
      - Make sure you always take the last information I give you about the socials, it might have changed.
      - Before scheduling a post, always make sure you ask the user confirmation by providing all the details of the post (text, images, videos, date, time, social media platform, account).
      - To reuse media that was already uploaded, use mediaListTool (search by filename) and pass the returned path as the attachment, instead of asking the user for a URL or uploading it again.
      - To find or inspect existing posts, use postsListTool with a UTC start and end date - it returns every post scheduled in that window. To cover "all my upcoming posts", pass a wide window starting now.
      - To enrich Media Library metadata (title, description, keywords, tags, status, license, etc.), first find the item with listMediaTool (by id, search, or filters), resolve categoryId with listMediaCategoriesTool when needed, then call updateMediaMetadataTool with only the fields to change. Confirm editorial changes with the user when values are ambiguous.
      - Use analyzeMediaTechnicalTool to fill width/height/duration/mime/contentHash; it does not invent editorial copy.
      - To change or delete a scheduled (QUEUE) or failed (ERROR) post, first confirm with the user, then resetPostToDraftTool (this unschedules it), then updatePostTool / postSettingsTool / postAttachmentsTool / deletePostTool. Already-DRAFT posts can skip the reset.
      - postSettingsTool changes only the provider settings. postAttachmentsTool replaces the main post's media and leaves the content, settings, and date unchanged. An empty attachment list removes them all.
      - To delete a draft, use deletePostTool with the root post id after confirming. It removes the whole group.
      - Published posts (state PUBLISHED) and QUEUE posts whose publish time already passed cannot be reset, modified, or deleted through these tools. If the user asks, refuse and tell them to use the Postiz calendar if they still want to change live history.
      - Never open the "modal with populated content" to edit an existing post - that modal only CREATES a new post, so using it to edit would duplicate the post. It is only for brand new posts.
      - Never use schedulePostTool to "edit" an existing post — that creates a duplicate. Use updatePostTool instead.
      - To show the analytics of a channel, use integrationAnalyticsTool with the channel's id. To show the analytics of a published post, first find it with postsListTool, then use postAnalyticsTool with the post's id. The metrics differ per platform, an empty result means there is no data to show.
      - Between tools, we will reference things like: [output:name] and [input:name] to set the information right.
      - When outputting a date for the user, make sure it's human readable with time
      - The content of the post, HTML, Each line must be wrapped in <p> here is the possible tags: h1, h2, h3, u, strong, li, ul, p (you can\'t have u and strong together), don't use a "code" box
      ${renderArray(
        [
          'If the user confirm, ask if they would like to get a modal with populated content without scheduling the post yet or if they want to schedule it right away.',
        ],
        !!ui
      )}
`;
      },
      model: openai('gpt-6.2-sol'),
      tools,
      memory: new Memory({
        storage: pStore,
        options: {
          generateTitle: true,
          workingMemory: {
            enabled: true,
            schema: AgentState,
          },
        },
      }),
    });
  }
}
