'use client';

import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import ToolkitGallery from '@/components/ToolkitGallery';
import Link from 'next/link';
import { Button, Heading, Paragraph, Icon, Badge, Text, CodiconName } from 'baukasten-ui/core';

const components = [
    'Button',
    'Input',
    'Label',
    'Badge',
    'Icon',
    'Menu',
    'ContextMenu',
    'Typography',
    'Table',
    'Slider',
];

const features: { icon: CodiconName; title: string; description: string }[] = [
    {
        icon: 'symbol-color',
        title: 'VS Code & Eclipse Theia Native',
        description:
            "Seamlessly integrates with VS Code or Eclipse Theia's theming system. All components automatically adapt to the user's selected color theme, providing a consistent look-and-feel.",
    },
    {
        icon: 'database',
        title: 'High-Performance Data Components',
        description:
            'Specialized components for domain-specific applications: virtualized tables handling thousands of rows, multi-column trees, and advanced data grids optimized for complex data visualization.',
    },
    {
        icon: 'desktop-download',
        title: 'Application UI Focus',
        description:
            'Purpose-built for professional medium to large screen applications. Optimized for data-intensive workflows, complex interfaces, and rich user experiences such development tools, analytics platforms, and domain-specific software.',
    },
    {
        icon: 'symbol-keyword',
        title: 'Design Tokens',
        description:
            'Built on a comprehensive design token system that ensures consistency and makes customization simple and predictable.',
    },
    {
        icon: 'json',
        title: 'Type-Safe',
        description:
            'Written in TypeScript with comprehensive type definitions. Get full IntelliSense support and catch errors at compile time.',
    },
    {
        icon: 'zap',
        title: 'Built for Speed',
        description:
            'Zero-runtime CSS-in-TypeScript with build-time extraction for optimal performance. Virtualization and efficient rendering strategies ensure smooth performance even with large datasets.',
    },
];

export default function Home() {
    return (
        <PageLayout>
            {/* Hero Section */}
            <div
                style={{
                    textAlign: 'center',
                    padding:
                        'calc(var(--bk-spacing-12) * 1.5) var(--bk-spacing-8) var(--bk-spacing-12)',
                    // Out to the edges of the page, whatever its padding.
                    margin: 'calc(var(--page-padding) * -1) calc(var(--page-padding) * -1) var(--bk-spacing-12)',
                    background:
                        'linear-gradient(180deg, var(--vscode-editor-background) 0%, var(--vscode-sideBar-background) 100%)',
                    borderRadius: '0 0 var(--bk-radius-lg) var(--bk-radius-lg)',
                    borderBottom: '1px solid var(--vscode-panel-border)',
                    position: 'relative',
                    overflow: 'hidden',
                }}
            >
                <div
                    style={{
                        position: 'absolute',
                        top: '0',
                        left: '50%',
                        transform: 'translateX(-50%)',
                        width: '800px',
                        height: '400px',
                        background:
                            'radial-gradient(circle, var(--vscode-button-background) 0%, transparent 70%)',
                        opacity: 0.15,
                        pointerEvents: 'none',
                        filter: 'blur(60px)',
                    }}
                />

                <div
                    style={{ position: 'relative', zIndex: 1, maxWidth: '900px', margin: '0 auto' }}
                >
                    <Heading
                        level={1}
                        style={{
                            margin: '0 0 var(--bk-spacing-6) 0',
                            fontSize: 'clamp(3rem, 6vw, 4.5rem)',
                            fontWeight: 700,
                            lineHeight: 1.1,
                            letterSpacing: '-0.03em',
                        }}
                    >
                        Build Dense & Rich Domain-Specific Applications
                    </Heading>

                    <Paragraph
                        style={{
                            margin: '0 auto var(--bk-spacing-8)',
                            maxWidth: '700px',
                            fontSize: 'calc(var(--vscode-font-size) * 1.1)',
                            lineHeight: 1.7,
                            color: 'var(--vscode-descriptionForeground)',
                        }}
                    >
                        A comprehensive React component library designed for domain-specific
                        applications. Powered by React, TypeScript, and vanilla-extract for modern,
                        type-safe development.
                    </Paragraph>

                    {/* USP Highlights */}
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(min(250px, 100%), 1fr))',
                            gap: 'var(--bk-spacing-4)',
                            maxWidth: '900px',
                            margin: '0 auto var(--bk-spacing-8)',
                            textAlign: 'left',
                        }}
                    >
                        <div
                            style={{
                                padding: 'var(--bk-spacing-5)',
                                backgroundColor: 'var(--vscode-editor-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-button-background)',
                                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-2)',
                                    marginBottom: 'var(--bk-spacing-2)',
                                }}
                            >
                                <Icon
                                    name="extensions"
                                    style={{
                                        fontSize: '24px',
                                        color: 'var(--vscode-button-background)',
                                    }}
                                />
                                <Text
                                    style={{
                                        fontWeight: 700,
                                        fontSize: 'calc(var(--vscode-font-size) * 1.05)',
                                        color: 'var(--vscode-foreground)',
                                    }}
                                >
                                    Seamless Integration
                                </Text>
                            </div>
                            <Text
                                style={{
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    color: 'var(--vscode-descriptionForeground)',
                                    lineHeight: 1.6,
                                }}
                            >
                                Consistent look-and-feel with VS Code and Eclipse Theia out of the
                                box
                            </Text>
                        </div>

                        <div
                            style={{
                                padding: 'var(--bk-spacing-5)',
                                backgroundColor: 'var(--vscode-editor-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-button-background)',
                                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-2)',
                                    marginBottom: 'var(--bk-spacing-2)',
                                }}
                            >
                                <Icon
                                    name="database"
                                    style={{
                                        fontSize: '24px',
                                        color: 'var(--vscode-button-background)',
                                    }}
                                />
                                <Text
                                    style={{
                                        fontWeight: 700,
                                        fontSize: 'calc(var(--vscode-font-size) * 1.05)',
                                        color: 'var(--vscode-foreground)',
                                    }}
                                >
                                    Domain-Specific Tools
                                </Text>
                            </div>
                            <Text
                                style={{
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    color: 'var(--vscode-descriptionForeground)',
                                    lineHeight: 1.6,
                                }}
                            >
                                Efficient & Performant components for complex data
                            </Text>
                        </div>

                        <div
                            style={{
                                padding: 'var(--bk-spacing-5)',
                                backgroundColor: 'var(--vscode-editor-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-button-background)',
                                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-2)',
                                    marginBottom: 'var(--bk-spacing-2)',
                                }}
                            >
                                <Icon
                                    name="robot"
                                    style={{
                                        fontSize: '24px',
                                        color: 'var(--vscode-button-background)',
                                    }}
                                />
                                <Text
                                    style={{
                                        fontWeight: 700,
                                        fontSize: 'calc(var(--vscode-font-size) * 1.05)',
                                        color: 'var(--vscode-foreground)',
                                    }}
                                >
                                    AI Ready
                                </Text>
                            </div>
                            <Text
                                style={{
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    color: 'var(--vscode-descriptionForeground)',
                                    lineHeight: 1.6,
                                }}
                            >
                                Get our Agent Skill to speed up Agentic UI Development & achieve
                                faster design iterations
                            </Text>
                        </div>
                    </div>

                    <div
                        style={{
                            display: 'flex',
                            gap: 'var(--bk-spacing-4)',
                            justifyContent: 'center',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                        }}
                    >
                        <Link href="/installation" style={{ textDecoration: 'none' }}>
                            <Button variant="primary" size="lg">
                                <Icon
                                    name="rocket"
                                    style={{ marginRight: 'var(--bk-spacing-2)' }}
                                />
                                Get Started
                            </Button>
                        </Link>
                        <Link href="/components/accordion" style={{ textDecoration: 'none' }}>
                            <Button variant="secondary" size="lg">
                                <Icon
                                    name="library"
                                    style={{ marginRight: 'var(--bk-spacing-2)' }}
                                />
                                Components
                            </Button>
                        </Link>
                        <Link href="/storybook" style={{ textDecoration: 'none' }}>
                            <Button variant="secondary" size="lg">
                                <Icon name="book" style={{ marginRight: 'var(--bk-spacing-2)' }} />
                                Storybook
                            </Button>
                        </Link>
                        <a
                            href="https://github.com/typefox/baukasten"
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ textDecoration: 'none' }}
                        >
                            <Button variant="secondary" size="lg">
                                <Icon
                                    name="github"
                                    style={{ marginRight: 'var(--bk-spacing-2)' }}
                                />
                                GitHub
                            </Button>
                        </a>
                    </div>
                </div>
            </div>

            {/* Quick Start Code */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))',
                    gap: 'var(--bk-spacing-4)',
                    marginBottom: 'var(--bk-spacing-12)',
                }}
            >
                <div>
                    <Text
                        style={{
                            display: 'block',
                            marginBottom: 'var(--bk-spacing-3)',
                            color: 'var(--vscode-descriptionForeground)',
                            fontSize: 'var(--vscode-font-size)',
                        }}
                    >
                        <Icon name="terminal" style={{ marginRight: 'var(--bk-spacing-2)' }} />
                        Install
                    </Text>
                    <CodeBlock code="npm install baukasten-ui" language="bash" />
                </div>

                <div>
                    <Text
                        style={{
                            display: 'block',
                            marginBottom: 'var(--bk-spacing-3)',
                            color: 'var(--vscode-descriptionForeground)',
                            fontSize: 'var(--vscode-font-size)',
                        }}
                    >
                        <Icon name="code" style={{ marginRight: 'var(--bk-spacing-2)' }} />
                        Import
                    </Text>
                    <CodeBlock
                        code="import { Button } from 'baukasten-ui/core'"
                        language="typescript"
                    />
                </div>
            </div>

            {/* Introduction Section */}
            <div
                style={{
                    marginBottom: 'var(--bk-spacing-12)',
                    padding: 'var(--bk-spacing-10) var(--bk-spacing-8)',
                    backgroundColor: 'var(--vscode-editor-background)',
                    borderRadius: 'var(--bk-radius-lg)',
                    border: '1px solid var(--vscode-panel-border)',
                }}
            >
                <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
                    <div style={{ textAlign: 'center', marginBottom: 'var(--bk-spacing-8)' }}>
                        <Heading
                            level={2}
                            style={{
                                marginBottom: 'var(--bk-spacing-4)',
                                fontSize: 'calc(var(--vscode-font-size) * 2)',
                            }}
                        >
                            What is Baukasten?
                        </Heading>
                        <Paragraph
                            style={{
                                color: 'var(--vscode-descriptionForeground)',
                                fontSize: 'calc(var(--vscode-font-size) * 1.15)',
                                lineHeight: 1.8,
                                maxWidth: '800px',
                                margin: '0 auto',
                            }}
                        >
                            Baukasten (means construction kit in German) is a comprehensive React UI
                            component library specifically designed for building{' '}
                            <strong style={{ color: 'var(--vscode-foreground)' }}>
                                domain-specific, data-intensive applications
                            </strong>
                            . It seamlessly integrates with VS Code and Theia when embedded,
                            providing specialized components like high-performance tables and
                            multi-column trees.
                        </Paragraph>
                    </div>

                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
                            gap: 'var(--bk-spacing-6)',
                            marginBottom: 'var(--bk-spacing-6)',
                        }}
                    >
                        <div
                            style={{
                                padding: 'var(--bk-spacing-6)',
                                backgroundColor: 'var(--vscode-sideBar-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-panel-border)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-3)',
                                    marginBottom: 'var(--bk-spacing-3)',
                                }}
                            >
                                <Icon
                                    name="window"
                                    style={{
                                        fontSize: '32px',
                                        color: 'var(--vscode-symbolIcon-classForeground)',
                                    }}
                                />
                                <Heading level={4} style={{ margin: 0 }}>
                                    Multi-target
                                </Heading>
                            </div>
                            <Paragraph
                                style={{
                                    color: 'var(--vscode-descriptionForeground)',
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    margin: 0,
                                    lineHeight: 1.6,
                                }}
                            >
                                Building for VSCode, Theia, Web or Electron, Baukasten has the same,
                                look, feel and customization capabilities across all platforms.
                            </Paragraph>
                        </div>

                        <div
                            style={{
                                padding: 'var(--bk-spacing-6)',
                                backgroundColor: 'var(--vscode-sideBar-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-panel-border)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-3)',
                                    marginBottom: 'var(--bk-spacing-3)',
                                }}
                            >
                                <Icon
                                    name="extensions"
                                    style={{
                                        fontSize: '32px',
                                        color: 'var(--vscode-symbolIcon-interfaceForeground)',
                                    }}
                                />
                                <Heading level={4} style={{ margin: 0 }}>
                                    VSCode & Theia Extensions
                                </Heading>
                            </div>
                            <Paragraph
                                style={{
                                    color: 'var(--vscode-descriptionForeground)',
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    margin: 0,
                                    lineHeight: 1.6,
                                }}
                            >
                                Create powerful IDE extensions with components that seamlessly
                                integrate with VSCode's native theming and design language
                            </Paragraph>
                        </div>

                        <div
                            style={{
                                padding: 'var(--bk-spacing-6)',
                                backgroundColor: 'var(--vscode-sideBar-background)',
                                borderRadius: 'var(--bk-radius-md)',
                                border: '1px solid var(--vscode-panel-border)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-3)',
                                    marginBottom: 'var(--bk-spacing-3)',
                                }}
                            >
                                <Icon
                                    name="globe"
                                    style={{
                                        fontSize: '32px',
                                        color: 'var(--vscode-symbolIcon-namespaceForeground)',
                                    }}
                                />
                                <Heading level={4} style={{ margin: 0 }}>
                                    Web Applications
                                </Heading>
                            </div>
                            <Paragraph
                                style={{
                                    color: 'var(--vscode-descriptionForeground)',
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    margin: 0,
                                    lineHeight: 1.6,
                                }}
                            >
                                Deploy sophisticated web applications with professional-grade
                                components designed for complex workflows and data visualization
                            </Paragraph>
                        </div>
                    </div>

                    <div
                        style={{
                            padding: 'var(--bk-spacing-6)',
                            backgroundColor: 'var(--vscode-textCodeBlock-background)',
                            borderRadius: 'var(--bk-radius-md)',
                            borderLeft: '3px solid var(--vscode-button-background)',
                        }}
                    >
                        <Paragraph
                            style={{
                                margin: 0,
                                color: 'var(--vscode-foreground)',
                                fontSize: 'calc(var(--vscode-font-size) * 1.05)',
                                lineHeight: 1.7,
                            }}
                        >
                            <Icon
                                name="info"
                                style={{
                                    marginRight: 'var(--bk-spacing-2)',
                                    color: 'var(--vscode-button-background)',
                                }}
                            />
                            Baukasten design system is inspired by VSCode/Theia, to a offer a
                            seamless UI integration within these platforms. But you can customize
                            the theming to fit your own brand and style.
                        </Paragraph>
                    </div>
                </div>
            </div>

            {/* Component Showcase */}
            <div style={{ marginBottom: 'var(--bk-spacing-12)' }}>
                <div style={{ textAlign: 'center', marginBottom: 'var(--bk-spacing-8)' }}>
                    <Heading
                        level={2}
                        style={{
                            marginBottom: 'var(--bk-spacing-4)',
                            fontSize: 'calc(var(--vscode-font-size) * 2)',
                        }}
                    >
                        Component Toolkit
                    </Heading>
                    <Paragraph
                        style={{
                            color: 'var(--vscode-descriptionForeground)',
                            fontSize: 'calc(var(--vscode-font-size) * 1.1)',
                            maxWidth: '700px',
                            margin: '0 auto',
                        }}
                    >
                        A rich set of UI primitives — from form controls and data tables to
                        navigation and feedback components
                    </Paragraph>
                </div>
                <ToolkitGallery />
            </div>

            {/* Features */}
            <div style={{ marginBottom: 'var(--bk-spacing-12)' }}>
                <div style={{ textAlign: 'center', marginBottom: 'var(--bk-spacing-10)' }}>
                    <Heading
                        level={2}
                        style={{
                            marginBottom: 'var(--bk-spacing-4)',
                            fontSize: 'calc(var(--vscode-font-size) * 2)',
                        }}
                    >
                        Built for Professional Applications
                    </Heading>
                    <Paragraph
                        style={{
                            color: 'var(--vscode-descriptionForeground)',
                            fontSize: 'calc(var(--vscode-font-size) * 1.1)',
                            maxWidth: '700px',
                            margin: '0 auto',
                        }}
                    >
                        Every feature is designed to help you build production-ready applications
                        faster
                    </Paragraph>
                </div>

                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))',
                        gap: 'var(--bk-spacing-5)',
                        marginBottom: 'var(--bk-spacing-8)',
                    }}
                >
                    {features.map((feature, index) => (
                        <div
                            key={index}
                            style={{
                                backgroundColor: 'var(--vscode-editor-background)',
                                border: '1px solid var(--vscode-panel-border)',
                                borderRadius: 'var(--bk-radius-md)',
                                padding: 'var(--bk-spacing-7)',
                                transition: 'all 0.2s ease',
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor =
                                    'var(--vscode-sideBar-background)';
                                e.currentTarget.style.borderColor = 'var(--vscode-focusBorder)';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor =
                                    'var(--vscode-editor-background)';
                                e.currentTarget.style.borderColor = 'var(--vscode-panel-border)';
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 'var(--bk-spacing-3)',
                                    marginBottom: 'var(--bk-spacing-3)',
                                }}
                            >
                                <Icon
                                    name={feature.icon}
                                    style={{
                                        fontSize: '32px',
                                        color: 'var(--vscode-button-background)',
                                    }}
                                />
                                <Heading
                                    level={3}
                                    style={{
                                        margin: 0,
                                        fontSize: 'calc(var(--vscode-font-size) * 1.2)',
                                        fontWeight: 600,
                                    }}
                                >
                                    {feature.title}
                                </Heading>
                            </div>

                            <Paragraph
                                style={{
                                    color: 'var(--vscode-descriptionForeground)',
                                    lineHeight: 1.7,
                                    margin: 0,
                                    fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                }}
                            >
                                {feature.description}
                            </Paragraph>
                        </div>
                    ))}
                </div>
            </div>

            {/* AI-Ready */}
            <div style={{ marginBottom: 'var(--bk-spacing-12)' }}>
                <div style={{ textAlign: 'center', marginBottom: 'var(--bk-spacing-10)' }}>
                    <Heading
                        level={2}
                        style={{
                            marginBottom: 'var(--bk-spacing-4)',
                            fontSize: 'calc(var(--vscode-font-size) * 2)',
                        }}
                    >
                        AI-Ready
                        <Icon
                            name="sparkle"
                            style={{
                                fontSize: 'calc(var(--vscode-font-size) * 1.4)',
                                color: 'var(--vscode-button-background)',
                                marginLeft: 'var(--bk-spacing-2)',
                                verticalAlign: 'middle',
                            }}
                        />
                        <Badge
                            variant="info"
                            size="sm"
                            style={{
                                marginLeft: 'var(--bk-spacing-2)',
                                verticalAlign: 'middle',
                            }}
                        >
                            New
                        </Badge>
                    </Heading>
                    <Paragraph
                        style={{
                            color: 'var(--vscode-descriptionForeground)',
                            fontSize: 'calc(var(--vscode-font-size) * 1.1)',
                            maxWidth: '720px',
                            margin: '0 auto',
                        }}
                    >
                        Baukasten ships with an agent skill so coding assistants generate accurate
                        Baukasten UI out of the box — correct imports, real props, real defaults. No
                        more invented APIs.
                    </Paragraph>
                </div>

                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
                        gap: 'var(--bk-spacing-6)',
                        alignItems: 'stretch',
                    }}
                >
                    <div
                        style={{
                            backgroundColor: 'var(--vscode-editor-background)',
                            border: '1px solid var(--vscode-panel-border)',
                            borderRadius: 'var(--bk-radius-md)',
                            padding: 'var(--bk-spacing-7)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--bk-spacing-4)',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 'var(--bk-gap-md)',
                            }}
                        >
                            <Icon
                                name="hubot"
                                style={{
                                    fontSize: '32px',
                                    color: 'var(--vscode-button-background)',
                                }}
                            />
                            <Heading
                                level={3}
                                style={{
                                    margin: 0,
                                    fontSize: 'calc(var(--vscode-font-size) * 1.2)',
                                    fontWeight: 600,
                                }}
                            >
                                Built-in Agent skill
                            </Heading>
                        </div>
                        <Paragraph
                            style={{
                                color: 'var(--vscode-descriptionForeground)',
                                lineHeight: 1.7,
                                margin: 0,
                                fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                            }}
                        >
                            The <code>write-baukasten</code> skill loads automatically whenever your
                            coding agent sees an import from <code>baukasten-ui</code>. It carries a
                            full reference for every component — props, defaults, variants,
                            patterns, and platform-specific setup — audited against the source.
                        </Paragraph>
                        <ul
                            style={{
                                listStyle: 'none',
                                padding: 0,
                                margin: 0,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 'var(--bk-spacing-2)',
                            }}
                        >
                            {[
                                'Accurate, source-audited prop tables',
                                'Knows the core / extra split and CSS setup',
                                'Steers the assistant away from VSCode-only hacks',
                                'No setup — just install baukasten-ui',
                            ].map((line) => (
                                <li
                                    key={line}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: 'var(--bk-gap-sm)',
                                        color: 'var(--vscode-foreground)',
                                        fontSize: 'calc(var(--vscode-font-size) * 0.95)',
                                    }}
                                >
                                    <Icon
                                        name="check"
                                        style={{
                                            fontSize: '16px',
                                            marginTop: '3px',
                                            color: 'var(--vscode-button-background)',
                                            flexShrink: 0,
                                        }}
                                    />
                                    <Text>{line}</Text>
                                </li>
                            ))}
                        </ul>
                    </div>

                    <div
                        style={{
                            backgroundColor:
                                'var(--vscode-terminal-background, var(--vscode-editor-background))',
                            border: '1px solid var(--vscode-panel-border)',
                            borderRadius: 'var(--bk-radius-md)',
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 'var(--bk-gap-sm)',
                                padding: 'var(--bk-padding-sm) var(--bk-padding-md)',
                                backgroundColor:
                                    'var(--vscode-titleBar-activeBackground, var(--vscode-sideBar-background))',
                                borderBottom: '1px solid var(--vscode-panel-border)',
                            }}
                        >
                            <span
                                style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: '50%',
                                    backgroundColor: '#ff5f57',
                                }}
                            />
                            <span
                                style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: '50%',
                                    backgroundColor: '#febc2e',
                                }}
                            />
                            <span
                                style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: '50%',
                                    backgroundColor: '#28c840',
                                }}
                            />
                            <Text
                                size="xs"
                                color="muted"
                                style={{ marginLeft: 'var(--bk-spacing-2)' }}
                            >
                                agent — baukasten
                            </Text>
                        </div>
                        <pre
                            style={{
                                margin: 0,
                                padding: 'var(--bk-padding-md)',
                                fontFamily:
                                    'var(--vscode-editor-font-family, ui-monospace, "SF Mono", Menlo, Consolas, monospace)',
                                fontSize: '12px',
                                lineHeight: 1.55,
                                color: 'var(--vscode-terminal-foreground, var(--vscode-foreground))',
                                overflowX: 'auto',
                                whiteSpace: 'pre',
                                flex: 1,
                            }}
                        >
                            {`❯ Using baukasten, I would like to create a domain
  specific application, that will run as a VSCode
  extension.
  ⎿  ⧉ Selected 1 lines from package.json in Visual Studio Code

⏺ Happy to help scaffold that. Before I start, let
  me read baukasten skill.

⏺ Skill(write-baukasten)
  ⎿  Successfully loaded skill

⏺ What domain/purpose should this VSCode extension serve?`}
                        </pre>
                    </div>
                </div>
            </div>
        </PageLayout>
    );
}
