// BeeDazzle Fixture Swing: the same window as the Win32 fixture (../../README.md), packaged by
// jpackage as BeeDazzleFixtureSwing.exe with its own runtime. Component names are the ids; the
// swatch is a non-opaque panel, so it shows the window's background. Closing it exits with 0.
import java.awt.Dimension;
import javax.swing.*;

public class FixtureSwing {
  private static int presses;

  private static <T extends JComponent> T place(JPanel parent, T component, String name, int x, int y, int w, int h) {
    component.setName(name);
    component.setBounds(x, y, w, h);
    parent.add(component);
    return component;
  }

  public static void main(String[] args) {
    SwingUtilities.invokeLater(() -> {
      JFrame frame = new JFrame("BeeDazzle Fixture Swing");
      frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
      frame.setResizable(false);
      JPanel content = new JPanel(null);
      content.setPreferredSize(new Dimension(480, 360));
      JLabel label = place(content, new JLabel("Fixture label"), "fixtureLabel", 16, 16, 300, 20);
      JButton button = place(content, new JButton("Fixture button"), "fixtureButton", 16, 44, 140, 28);
      place(content, new JTextField("Fixture text"), "fixtureText", 16, 80, 300, 22);
      place(content, new JCheckBox("Fixture check"), "fixtureCheck", 16, 110, 200, 22).setOpaque(false);
      JPanel swatch = place(content, new JPanel(), "fixtureSwatch", 16, 144, 448, 200);
      swatch.setOpaque(false);
      swatch.getAccessibleContext().setAccessibleName("Fixture swatch");
      button.addActionListener(e -> label.setText("Pressed " + ++presses));
      frame.setContentPane(content);
      frame.pack();
      frame.setLocationByPlatform(true);
      frame.setVisible(true);
    });
  }
}
