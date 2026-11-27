import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { BlurView } from "expo-blur";
import { Tabs } from "expo-router";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useTheme } from "../../context/ThemeContext";
import { useTicketBadge } from "../../context/TicketBadgeContext";
import { useWebKeyboard } from "../../lib/keyboard";
import { useTabBarHeight } from "../../lib/tabBar";

// The three destinations a student reaches most often get one-tap access
// here. Everything else (Settings, Profile, SUS Survey, chat History) stays
// behind the hamburger drawer each tab screen still renders, since those
// aren't frequent enough to earn a permanent tab slot.
export default function TabsLayout() {
  const { colors, isDark } = useTheme();
  const { unseenCount } = useTicketBadge();
  const { width } = useWindowDimensions();
  const tabBarHeight = useTabBarHeight();
  // tabBarHideOnKeyboard (below) works from keyboard events the web app
  // never gets, so on the web the tab bar is hidden here instead.
  const isWebKeyboardOpen = useWebKeyboard().open;
  // Same colors as the tint options below. Taken from the theme rather than
  // the tab bar's `color` arg, whose type (RN 0.88 ColorValue) the icon
  // library doesn't accept.
  const tabIconColor = (focused: boolean) => (focused ? colors.accentText : colors.textMuted);
  // Tab icon (the active tab's pill is tabBarActiveBackgroundColor below).
  const TabIcon = ({ name, focused, size }: { name: keyof typeof MaterialIcons.glyphMap; focused: boolean; size: number }) => (
    <View
      style={{
        width: 56,
        height: 24,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "transparent",
      }}
    >
      <MaterialIcons name={name} size={size - 2} color={tabIconColor(focused)} />
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accentText,
        tabBarInactiveTintColor: colors.textMuted,
        // The active tab's tinted pill covers both its icon and its label
        // (testers found a pill behind the icon alone looked misplaced).
        tabBarActiveBackgroundColor: `${colors.accentText}1F`,
        tabBarItemStyle: { borderRadius: 18, marginHorizontal: width < 360 ? 2 : 8, marginBottom: 4, overflow: "hidden" },
        // Frosted glass: the bar floats over the screen (each tab screen
        // leaves room for it - see lib/tabBar.ts) and blurs what scrolls
        // behind it, under a mostly-opaque tint so the labels stay easy to
        // read. Android doesn't blur (expo-blur's default there) - it just
        // gets the tint, so scrolling stays smooth on slower phones.
        tabBarStyle: {
          position: "absolute",
          backgroundColor: "transparent",
          borderTopColor: colors.border,
          elevation: 0,
          paddingTop: 4,
          height: tabBarHeight,
          ...(isWebKeyboardOpen ? { display: "none" as const } : null),
        },
        tabBarBackground: () => (
          <BlurView intensity={40} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: `${colors.surface}B8` }]} />
          </BlurView>
        ),
        // A point smaller on narrow phones (iPhone SE size) so "Announcements"
        // isn't cut off. The installed app also follows the phone's own text
        // size setting, which cut it to "Announcemen..." on some Androids: the
        // label keeps its size there and shrinks to fit its tab if needed.
        tabBarLabelStyle: { fontFamily: "Montserrat_700Bold", fontSize: width < 360 ? 10 : 11, marginTop: 2 },
        tabBarAllowFontScaling: false,
        tabBarLabel: ({ color, children }) => (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            allowFontScaling={false}
            style={{ color, fontFamily: "Montserrat_700Bold", fontSize: width < 360 ? 10 : 11, marginTop: 2 }}
          >
            {children}
          </Text>
        ),
        // Without this, the tab bar stays reserved at the bottom when the
        // keyboard opens, which throws off each screen's own
        // KeyboardAvoidingView math - the chat input in particular would
        // end up hidden behind the keyboard instead of rising above it.
        tabBarHideOnKeyboard: true,
        // Screens slide a little and cross-fade when switching tabs instead
        // of snapping.
        animation: "shift",
        // Build Tickets and Announcements right after login instead of on
        // the first tap, so opening them is instant - no blank screen while
        // they appear and load.
        lazy: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Chat",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="chat-bubble-outline" focused={focused} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="tickets"
        options={{
          title: "Tickets",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="confirmation-number" focused={focused} size={size} />
          ),
          tabBarBadge: unseenCount > 0 ? unseenCount : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.errorRed },
        }}
      />
      <Tabs.Screen
        name="announcements"
        options={{
          title: "Announcements",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="campaign" focused={focused} size={size} />
          ),
        }}
      />
    </Tabs>
  );
}
