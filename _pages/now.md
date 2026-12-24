---
layout: archive
title: "The Now Page"
seo_title: "Now - Patryk Chojecki"
description: "What I’m up to, what I’m focused on, and life in Taipei. Personal updates from Patryk Chojecki."
excerpt: "What I’m up to, what I’m focused on, and life in Taipei. Personal updates from Patryk Chojecki."
permalink: /now/
author_profile: true
redirect_from:
  - /now.html
---

<div class="journal">
  {% include journal-note.html note=site.data.journal.first latest=true %}

  <section class="journal-activity" aria-labelledby="latest-activity">
    <h2 id="latest-activity">Elsewhere on the site</h2>
    {% assign projects = site.portfolio | where_exp: "project", "project.last_modified_at != nil" | sort: "last_modified_at" | reverse %}
    <dl>
      <dt>Recent projects</dt>
      <dd>
        {% for project in projects limit: 3 %}
          <a href="{{ '/projects/' | relative_url }}#{{ project.slug | escape }}">{{ project.title | escape }}</a>{% unless forloop.last %} · {% endunless %}
        {% endfor %}
      </dd>
      {% assign month = site.data.stocks.history.first %}
      <dt>Portfolio</dt>
      <dd>
        {% if month %}
          <a href="{{ '/stocks/' | relative_url }}#position-changes">{{ month.date | date: "%B %Y" }}</a> ·
          {% for change in month.changes limit: 3 %}
            {{ change[1] | capitalize | escape }} ${{ change[0] | escape }}{% unless forloop.last %}, {% endunless %}
          {% else %}
            No net position changes
          {% endfor %}
          {% if month.changes.size > 3 %}and {{ month.changes.size | minus: 3 }} more{% endif %}
        {% else %}
          <a href="{{ '/stocks/' | relative_url }}">{{ site.data.stocks.holdings.size }} holdings</a> · {{ site.data.stocks.updated | date: "%-d %B %Y" }}
        {% endif %}
      </dd>
    </dl>
  </section>

  {% include xbox-activity.html %}

  {% if site.data.journal.size > 1 %}
    <section class="journal-archive" aria-labelledby="archive">
      <h2 id="archive">Archive</h2>
      {% if site.data.journal.size > 2 %}
        <nav aria-label="Earlier notes">
          {% for note in site.data.journal offset: 1 %}
            <a href="#{{ note.month }}">{{ note.date | date: "%b %Y" }}</a>
          {% endfor %}
        </nav>
      {% endif %}
      {% for note in site.data.journal offset: 1 %}
        {% include journal-note.html note=note lazy=true %}
      {% endfor %}
    </section>
  {% endif %}

  <p class="journal-credit">From {{ site.author.location }} 🇹🇼 · Inspired by <a href="https://nownownow.com/about">Derek Sivers’ now page</a>.</p>
</div>
